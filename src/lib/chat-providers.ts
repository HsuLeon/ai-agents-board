import { createInterface } from "node:readline";
import { execFile, spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mkdtemp, rmdir } from "node:fs/promises";
import {checkedHost,legacyHost} from "./ollama-host";
import { type Member, type Catalog, type Health, type Source } from "./chat";

import {monitor,recordModel,timeout,type ModelLog} from "./model-activity";
import {fit,type Prompt} from "./context-budget";
import {redact,mask} from "./secret";
import {UserError, OllamaIdleError, ollamaAnswer,type Progress} from "./reply-stream";
import {policy} from "./agent-memory";
import {info} from "./space-store";

type Access={roomId:string;label?:string;retry?:boolean;repeated?:boolean} & ({purpose:"full"}|{purpose:"question"|"discussion";revision:number});
export class SharingChanged extends UserError {
  constructor(){super("分享設定或工作區限制已變更，請重新確認。");}
}

// Check after CLI authentication, immediately before handing over the prompt.
async function authorizeCloud(access:Access,signal:AbortSignal){
  const [cfg,sharing]=await Promise.all([info(access.roomId),policy(access.roomId)]);
  signal.throwIfAborted();
  if(cfg.restricted||cfg.space?.local||sharing.mode==="local")throw new SharingChanged();
  if(access.purpose==="full"){
    if(sharing.mode!=="full")throw new SharingChanged();
  }else if(sharing.revision!==access.revision||
    (access.purpose==="discussion"&&sharing.mode==="selected"&&!sharing.rounds)){
    throw new SharingChanged();
  }
}

function ollamaEndpoint(host: string, endpoint: "tags" | "chat") {
  return "http://" + checkedHost(host) + ":11434/api/" + endpoint;
}

export async function testOllamaHost(input:string,model?:string){
  const host=checkedHost(input.trim());
  const connection=await installedModels(host);
  if(!connection.ollamaReachable)throw new UserError("無法連線到 "+host+":11434，請檢查 IP 與 Ollama 服務。");
  if(model&&!connection.models.includes(model))throw new UserError(host+" 沒有此模型，請重新測試並選擇模型。");
  return connection;
}
const localClaude = join(homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");

function runtime(source: Exclude<Source, "ollama">) {
  const exe = source === "codex" ? process.env.AAB_CODEX_BIN || "codex"
    : process.env.AAB_CLAUDE_BIN || (existsSync(localClaude) ? localClaude : "claude");
  // Keep board secrets, inherited API keys, cloud overrides and parent CLI settings out.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|PATHEXT|SYSTEMROOT|COMSPEC|WINDIR|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMFILES|PROGRAMDATA|HOME|HOMEDRIVE|HOMEPATH|TMP|TEMP|LANG|TERM|USERNAME|XDG_CONFIG_HOME)$/i.test(key)
  ));
  return {exe, options:{env:{...env,NODE_ENV:process.env.NODE_ENV},cwd:tmpdir(),windowsHide:true}};
}

const claudeFlags=["-p","--safe-mode","--restricted","--tools","","--strict-mcp-config","--disable-slash-commands","--no-session-persistence"];

// Ask the installed CLI for its catalog. No user turn or project is sent.
export async function catalog(source:"codex"|"claude"):Promise<Catalog> {
  const {exe,options}=runtime(source);
  const codex=source==="codex";
  const args=codex ? ["app-server","--stdio"] :
    [...claudeFlags,"--input-format","stream-json","--output-format","stream-json","--verbose"];
  return new Promise(resolve=>{
    const p=spawn(exe,args,options);
    const timeout=setTimeout(()=>finish(),12000);
    function finish(result:Catalog={options:[]}) {
      clearTimeout(timeout);
      resolve(result);
      p.stdin.end();
      if(p.exitCode===null && !p.killed) p.kill();
    }
    p.on("error",()=>finish());
    p.on("exit",()=>finish());
    p.stderr.resume();
    p.stdin.on("error",()=>finish());
    const send=(value:object)=>p.stdin.write(JSON.stringify(value)+"\n");
    const valid=(id:unknown)=>typeof id==="string" && /^[\w][\w./:-]{0,119}$/.test(id);
    createInterface({input:p.stdout}).on("line",line=>{
      try {
        const row=JSON.parse(line);
        if (codex && row.id===1) {
          send({method:"initialized"});
          send({method:"model/list",params:{},id:2});
        } else if (codex && row.id===2) {
          const models:{model:string;displayName:string;isDefault:boolean}[]=row.result.data;
          finish({defaultModel:models.find(m=>m.isDefault)?.model,
            options:models.filter(m=>valid(m.model)).map(m=>({value:m.model,label:m.displayName||m.model}))});
        } else if (!codex && row.type==="control_response") {
          const models:{value:string;displayName:string;description:string}[]=row.response.response.models;
          finish({defaultModel:models.find(m=>m.value==="default")?.description?.split(" · ")[0],
            options:models.filter(m=>m.value!=="default" && valid(m.value)).map(m=>({value:m.value,label:m.displayName||m.value}))});
        }
      } catch { finish(); }
    });
    send(codex ? {method:"initialize",id:1,params:{clientInfo:{name:"board_catalog",version:"1.0"}}}
      : {type:"control_request",request_id:"catalog",request:{subtype:"initialize"}});
  });
}

function cli(source: Exclude<Source, "ollama">, args: string[], input = "", signal?: AbortSignal) {
  const {exe,options}=runtime(source);
  return new Promise<{stdout: string; stderr: string}>((resolve, reject) => {
    const child = execFile(exe, args, {
      ...options, encoding: "utf8", signal,
      timeout: input ? 180000 : 12000, maxBuffer: 2 * 1024 * 1024
    }, (error, stdout, stderr) => {
      if (error) reject(new UserError("CLI 執行失敗，請確認登入狀態、模型名稱及方案額度。"));
      else resolve({ stdout, stderr });
    });
    child.stdin?.on("error", () => {}).end(input);
  });
}

async function loggedIn(provider: "codex" | "claude") {
  try {
    if (provider === "codex") {
      const {stdout, stderr} = await cli(provider, ["login", "status"]);
      return /logged in using ChatGPT/i.test(stdout + stderr);
    }
    const {stdout} = await cli(provider, ["auth", "status", "--json"]);
    const status = JSON.parse(stdout);
    return status.loggedIn === true && status.authMethod === "claude.ai" && status.apiProvider === "firstParty";
  } catch {
    return false;
  }
}

async function installedModels(host: string) {
  const offline = { ollamaHost: host, ollamaReachable: false, models: [] as string[] };
  try {
    const res = await fetch(ollamaEndpoint(host, "tags"), {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return offline;
    const data = await res.json();
    if (!Array.isArray(data?.models)) return offline;
    const models = data.models.filter((m: {remote_host?: string; name: string}) =>
      typeof m?.name === "string" && !m.remote_host && !/cloud/i.test(m.name)).map((m: {name: string}) => m.name);
    return { ollamaHost: host, ollamaReachable: true, models };
  } catch {
    return offline;
  }
}

export async function checkHealth(team:Member[]):Promise<Health>{
  const addresses=new Set(team.filter(a=>a.provider==="ollama").map(a=>a.ollamaHost??legacyHost()));
  if(!addresses.size)addresses.add(legacyHost());
  const [codex,claude,hosts]=await Promise.all([
    loggedIn("codex"),loggedIn("claude"),Promise.all([...addresses].map(installedModels))
  ]);
  return {codex,claude,hosts,...hosts[0]};
}

async function requestModel(agent: Member, prompt: Prompt, signal: AbortSignal, access:Access, format?:object, progress?:(event:Progress)=>void) {
  const {provider,model}=agent;
  const context=provider==="ollama"?agent.ollamaContext:undefined;
  const plan=fit(prompt,context);
  const cleaned=redact(plan.text);
  const text=cleaned.text;
  if(cleaned.high&&provider!=="ollama")throw new UserError("本次內容含高可信度憑證，已停止雲端傳送。請移除後重試。");
  if(model&&!/^[\w][\w./:-]{0,119}$/.test(model))throw new UserError("模型名稱格式不正確。");
  if(provider==="ollama"){
    const host=checkedHost(agent.ollamaHost??legacyHost());
    if(!model)throw new UserError("請選擇模型。");
    const connection=await installedModels(host);
    if(!connection.ollamaReachable)throw new UserError("無法連線到 Ollama 主機 "+host+":11434。");
    if(!connection.models.includes(model))throw new UserError("請選擇 Ollama 主機 "+host+" 上已安裝的模型。");
    // Coordination and preparation own their retry budgets. Never replay streamed text.
    const retryAllowed=access.retry??false;
    for(let attempt=0;;attempt++){
      signal.throwIfAborted();
      const retry=attempt>0||!!access.repeated;
      const activity=monitor(signal,access.roomId,agent.name,retry);
      const log:ModelLog={agent:agent.name,memberId:agent.id,model,purpose:access.label??({full:"閱讀或派工",discussion:"討論",question:"提問"})[access.purpose],
        at:Date.now(),ms:0,result:"失敗",estimated:plan.tokens,context,reserve:plan.reserve,cuts:plan.cuts,
        masked:cleaned.high+cleaned.low+plan.text.split(mask).length-1,retry};
      let sent=false;
      try{
        if(plan.overflow){
          log.result="超過上下文";
          throw new UserError("保留必要資料後仍需約 "+plan.tokens+" tokens，另預留 "+plan.reserve+"，超過設定 "+context+"。請縮小範圍或調高成員上下文。");
        }
        const result=await ollamaAnswer(ollamaEndpoint(host,"chat"),model,text,signal,
          event=>{if(event.delta&&progress)sent=true;progress?.(event);},timeout("IDLE"),format,
          {firstMs:timeout("FIRST"),totalMs:timeout("TOTAL"),context,onActivity:activity.tick});
        log.input=result.input;log.output=result.output;log.result="完成";
        return result;
      }catch(e){
        if(signal.aborted)log.result="已取消";
        else if(e instanceof UserError&&e.message.includes("總時限"))log.result="總時限";
        else if(e instanceof OllamaIdleError){
          log.result="閒置逾時";
          if(retryAllowed&&!sent&&!attempt)continue;
        }
        throw e;
      }finally{
        activity.finish();
        log.ms=Date.now()-log.at;
        await recordModel(access.roomId,log);
      }
    }
  }
  if (!await loggedIn(provider)) throw new UserError(provider === "codex"
    ? "請執行 codex login，使用 ChatGPT 登入。" : "請執行 claude auth login，使用 Claude 訂閱登入。");
  const modelArgs = model ? ["--model", model] : [];
  if (provider === "claude") {
    await authorizeCloud(access,signal);
    const {stdout} = await cli(provider, [...claudeFlags,"--output-format","json",...modelArgs], text, signal);
    const data=JSON.parse(stdout);
    if(data.is_error) throw new UserError("Claude 未完成回覆。");
    return {body:String(data.result??"").trim(),model:Object.keys(data.modelUsage??{}).join(", ")};
  }
  const dir = await mkdtemp(join(tmpdir(), "board-chat-"));
  try {
    await authorizeCloud(access,signal);
    const {stdout,stderr} = await cli("codex", ["exec", "--cd", dir, "--ignore-user-config",
      "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral",
      "--disable", "shell_tool", "--disable", "apps", "--disable", "plugins", "--disable", "hooks",
      "-c", 'web_search="disabled"', "--color", "never", ...modelArgs, "-"], text, signal);
    return {body:stdout.trim(),model:stderr.match(/^model:\s*([\w./:-]+)/mi)?.[1]};
  } finally {
    await rmdir(dir).catch(() => {});
  }
}

export async function complete(...args:Parameters<typeof requestModel>){
  try {return await requestModel(...args);}
  catch(error){
    const [agent,,signal,access]=args;
    signal.throwIfAborted();
    if(error instanceof SharingChanged)throw error;
    const ref=crypto.randomUUID().slice(0,8);
    const stage={full:"閱讀或派工",discussion:"討論",question:"提問"}[access.purpose];
    const source=agent.provider==="ollama"?"Ollama "+(agent.ollamaHost??legacyHost()):agent.provider;
    const text=error instanceof UserError?error.message:"模型未完成回覆，請檢查服務狀態。";
    const message=agent.name+" · "+stage+" · "+(agent.model||agent.provider)+" @ "+source+" · "+text+"（"+ref+"）";
    console.warn("model",ref,agent.id,access.purpose,agent.provider,error instanceof Error?error.name:"unknown",text.match(/HTTP [0-9]{3}/)?.[0]??"");
    if(error instanceof OllamaIdleError)throw new OllamaIdleError(message);
    throw new UserError(message);
  }
}
