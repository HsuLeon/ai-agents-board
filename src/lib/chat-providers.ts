import { createInterface } from "node:readline";
import { execFile, spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mkdtemp, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { randomUUID } from "node:crypto";
import { type Member, type Catalog, type Health, type Source } from "./chat";

import {ollamaAnswer,type Progress} from "./reply-stream";
import {policy} from "./agent-memory";
import {info} from "./space-store";

type Access={roomId:string} & ({purpose:"full"}|{purpose:"question"|"discussion";revision:number});
export class SharingChanged extends Error {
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

const defaultOllamaHost = "127.0.0.1";
const ollamaConfig = join(process.cwd(), ".aab-ollama-host");

function isOllamaHost(host: string) {
  if (host === defaultOllamaHost) return true;
  if (!isIPv4(host)) return false;
  const [first, second] = host.split(".").map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

async function getOllamaHost() {
  try {
    const host = (await readFile(ollamaConfig, "utf8")).trim();
    if (!isOllamaHost(host)) throw new Error("Ollama 主機設定無效。");
    return host;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaultOllamaHost;
    throw error;
  }
}

function ollamaEndpoint(host: string, endpoint: "tags" | "chat") {
  return "http://" + host + ":11434/api/" + endpoint;
}

export async function configureOllamaHost(input: string) {
  const host = input.trim() || defaultOllamaHost;
  if (!isOllamaHost(host)) throw new Error("請輸入區網 IPv4 位址，例如 192.168.1.50。本機請用 127.0.0.1。");
  const connection = await installedModels(host);
  if (!connection.ollamaReachable) throw new Error("無法連線到 " + host + ":11434，請確認 Ollama 已啟動且允許這台電腦連入。");
  const temporary = ollamaConfig + "." + randomUUID();
  try {
    await writeFile(temporary, host + "\n", { flag: "wx" });
    await rename(temporary, ollamaConfig);
  } finally {
    await rm(temporary, { force: true });
  }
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
      if (error) reject(new Error("CLI 執行失敗，請確認登入狀態、模型名稱及方案額度。"));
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

export async function checkHealth(): Promise<Health> {
  const [codex, claude, connection] = await Promise.all([
    loggedIn("codex"), loggedIn("claude"), getOllamaHost().then(installedModels)
  ]);
  return {codex, claude, ...connection};
}

export async function complete(agent: Member, prompt: string, signal: AbortSignal, access:Access, format?:object, progress?:(event:Progress)=>void) {
  const {provider, model} = agent;
  if (model && !/^[\w][\w./:-]{0,119}$/.test(model)) throw new Error("模型名稱格式不正確。");
  if (provider === "ollama") {
    const host = await getOllamaHost();
    const connection = await installedModels(host);
    if (!connection.ollamaReachable) throw new Error("無法連線到 Ollama 主機 " + host + ":11434。");
    if (!model || !connection.models.includes(model)) {
      throw new Error("請選擇 Ollama 主機 " + host + " 上已安裝的模型。");
    }
    if(access.purpose==="question")return ollamaAnswer(ollamaEndpoint(host,"chat"),model,prompt,signal,progress);
    const response = await fetch(ollamaEndpoint(host, "chat"), {
      redirect: "error",
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({model, format, stream: false, messages: [{role: "user", content: prompt}]}),
      signal: AbortSignal.any([signal, AbortSignal.timeout(240000)])
    });
    if (!response.ok) throw new Error("Ollama 回傳 HTTP "+response.status+"，請檢查模型和可用記憶體。");
    const data=await response.json();
    if(data.done_reason==="length")throw Error("Ollama 已達生成長度上限，回覆被截斷。");
    return {body:String(data.message?.content ?? "").trim(), model:data.model || model};
  }
  if (!await loggedIn(provider)) throw new Error(provider === "codex"
    ? "請執行 codex login，使用 ChatGPT 登入。" : "請執行 claude auth login，使用 Claude 訂閱登入。");
  const modelArgs = model ? ["--model", model] : [];
  if (provider === "claude") {
    await authorizeCloud(access,signal);
    const {stdout} = await cli(provider, [...claudeFlags,"--output-format","json",...modelArgs], prompt, signal);
    const data=JSON.parse(stdout);
    if(data.is_error) throw Error("Claude 未完成回覆。");
    return {body:String(data.result??"").trim(),model:Object.keys(data.modelUsage??{}).join(", ")};
  }
  const dir = await mkdtemp(join(tmpdir(), "board-chat-"));
  try {
    await authorizeCloud(access,signal);
    const {stdout,stderr} = await cli("codex", ["exec", "--cd", dir, "--ignore-user-config",
      "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral",
      "--disable", "shell_tool", "--disable", "apps", "--disable", "plugins", "--disable", "hooks",
      "-c", 'web_search="disabled"', "--color", "never", ...modelArgs, "-"], prompt, signal);
    return {body:stdout.trim(),model:stderr.match(/^model:\s*([\w./:-]+)/mi)?.[1]};
  } finally {
    await rmdir(dir).catch(() => {});
  }
}
