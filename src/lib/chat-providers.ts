import { createInterface } from "node:readline";
import { execFile, spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mkdtemp, rmdir } from "node:fs/promises";
import { available, type Member, type Catalog, type Health, type Source } from "./chat";

const ollama = "http://127.0.0.1:11434/api/";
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

async function installedModels(): Promise<string[]> {
  try {
    const res = await fetch(ollama + "tags", {cache: "no-store", signal: AbortSignal.timeout(4000)});
    const data = await res.json();
    return data.models.filter((m: {remote_host?: string; name: string}) =>
      !m.remote_host && !/cloud/i.test(m.name)).map((m: {name: string}) => m.name);
  } catch {
    return [];
  }
}

export async function checkHealth(): Promise<Health> {
  const [codex, claude, models] = await Promise.all([loggedIn("codex"), loggedIn("claude"), installedModels()]);
  return {codex, claude, models};
}

export async function complete(agent: Member, prompt: string, signal: AbortSignal, format?:object) {
  const {provider, model} = agent;
  if (model && !/^[\w][\w./:-]{0,119}$/.test(model)) throw new Error("模型名稱格式不正確。");
  if (provider === "ollama") {
    if (!model || !available(agent, {codex: false, claude: false, models: await installedModels()})) {
      throw new Error("請啟動 Ollama 並選擇已安裝的本機模型。");
    }
    const response = await fetch(ollama + "chat", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({model, format, stream: false, messages: [{role: "user", content: prompt}]}),
      signal: AbortSignal.any([signal, AbortSignal.timeout(240000)])
    });
    if (!response.ok) throw new Error("Ollama 無法產生回覆，請檢查模型和可用記憶體。");
    const data=await response.json();
    return {body:String(data.message?.content ?? "").trim(), model:data.model || model};
  }
  if (!await loggedIn(provider)) throw new Error(provider === "codex"
    ? "請執行 codex login，使用 ChatGPT 登入。" : "請執行 claude auth login，使用 Claude 訂閱登入。");
  const modelArgs = model ? ["--model", model] : [];
  if (provider === "claude") {
    const {stdout} = await cli(provider, [...claudeFlags,"--output-format","json",...modelArgs], prompt, signal);
    const data=JSON.parse(stdout);
    if(data.is_error) throw Error("Claude 未完成回覆。");
    return {body:String(data.result??"").trim(),model:Object.keys(data.modelUsage??{}).join(", ")};
  }
  const dir = await mkdtemp(join(tmpdir(), "board-chat-"));
  try {
    const {stdout,stderr} = await cli("codex", ["exec", "--cd", dir, "--ignore-user-config",
      "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral",
      "--disable", "shell_tool", "--disable", "apps", "--disable", "plugins", "--disable", "hooks",
      "-c", 'web_search="disabled"', "--color", "never", ...modelArgs, "-"], prompt, signal);
    return {body:stdout.trim(),model:stderr.match(/^model:\s*([\w./:-]+)/mi)?.[1]};
  } finally {
    await rmdir(dir).catch(() => {});
  }
}
