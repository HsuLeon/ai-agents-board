import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { z } from "zod";
import type { Flow, Output, Recipe } from "./dispatch";

export class Diagnostic extends Error {}
const digest=(data:Buffer)=>createHash("sha256").update(data).digest("hex");
const names=(recipe:Recipe)=>recipe==="win32"?["main.cpp","app.exe"]:["main.ts","main.js"];
export function deliveryRoot() {
  return resolve(process.env.AAB_DELIVERIES || join(process.cwd(),"deliveries"));
}
function folder(dir:string) {
  if(!/^job-[a-f0-9-]{36}-[a-f0-9-]{36}$/.test(dir)) throw Error("工作目錄無效。");
  return join(deliveryRoot(),dir);
}
async function verifyPath(path:string) {
  if((await realpath(path)).toLowerCase()!==resolve(path).toLowerCase()) throw Error("拒絕連結到工作目錄外的檔案。");
}
async function checked(path:string,expected:string) {
  await verifyPath(path);
  const data=await readFile(path);
  if(digest(data)!==expected) throw Error("專案檔案已變更，請重新立案。");
  return data;
}
export async function sourceFor(f:Flow) {
  const {dir,sourceHash}=f.output!;
  return (await checked(join(folder(dir),names(f.project!.recipe)[0]),sourceHash)).toString("utf8");
}
function block(body:string,lang:string) {
  const code=body.match(new RegExp("(?:^|\\n)\x60\x60\x60(?:"+lang+")[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n\x60\x60\x60","i"))?.[1];
  if(!code?.trim() || code.length>22000 || code.includes("\0")) throw new Diagnostic("需要完整的 "+lang+" 程式碼區塊，最多 22000 字。");
  return code;
}
function checkCpp(code:string) {
  // Limit translation-unit directives to known toolchain headers and constants.
  const allowed=/^(?:windows\.h|windowsx\.h|commctrl\.h|tchar\.h|strsafe\.h|shellapi\.h|dwmapi\.h|algorithm|array|atomic|chrono|cmath|cstdint|cstdio|cstdlib|cstring|cwchar|functional|iomanip|limits|map|memory|numeric|optional|queue|random|set|sstream|string|string_view|tuple|unordered_map|utility|vector)$/i;
  if(/\\[ \t]*(?:\r?\n)|__pragma|_Pragma|%:|\?\?=|\b(?:import|module|asm|__asm)\b/i.test(code)) throw new Diagnostic("請使用單檔 Win32 C++，不要使用模組、行接續或內嵌指令。");
  for (const line of code.split(/\r?\n/)) {
    if (!line.includes("#")) continue;
    const header=line.match(/^\s*#\s*include\s*<([\w.]+)>\s*(?:\/\/.*)?$/)?.[1];
    if (header && allowed.test(header)) continue;
    if (/^\s*#\s*(?:define\s+\w+(?:\s+[\w]+)?|ifndef\s+\w+|ifdef\s+\w+|endif|else)\s*(?:\/\/.*)?$/.test(line)) continue;
    throw new Diagnostic("只允許固定的系統標頭及簡單常數，請移除額外前置指令（含 #pragma）。");
  }
}

export async function writeSource(f:Flow,body:string) {
  const recipe=f.project!.recipe;
  const code=block(body,recipe==="win32"?"cpp|c\\+\\+":"ts|typescript");
  if(recipe==="win32") checkCpp(code);
  const data=Buffer.from(code+"\n");
  const dir=f.taskId+"-"+randomUUID();
  await mkdir(deliveryRoot(),{recursive:true});
  await verifyPath(deliveryRoot());
  await mkdir(folder(dir));
  await writeFile(join(folder(dir),names(recipe)[0]),data,{flag:"wx"});
  return {dir,sourceHash:digest(data),binaryHash:""};
}

const baseEnv=()=>({NODE_ENV:process.env.NODE_ENV,SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP});
function run(exe:string,args:string[],signal:AbortSignal,cwd:string,env:NodeJS.ProcessEnv,input?:object) {
  return new Promise<string>((resolve,reject)=>{
    const child=execFile(exe,args,{cwd,env,windowsHide:true,signal,timeout:45000,maxBuffer:1024*1024,encoding:"utf8"},(error,out,err)=>{
      if(!error) return resolve(out);
      if(error.killed || signal.aborted) return reject(Error("工具逾時或已停止。"));
      if(typeof error.code!=="number" || input) return reject(Error("本機工具無法執行，請檢查安裝與系統原則。"));
      const message=(out+"\n"+err).replaceAll(cwd,".").trim().slice(0,1600);
      reject(new Diagnostic("建置失敗 "+error.code+" "+message));
    });
    child.stdin?.on("error",()=>{}).end(input?JSON.stringify(input):"");
  });
}
async function script(cmd:"compile"|"test",input:object,signal:AbortSignal,cwd:string) {
  const text=await run(process.execPath,["--max-old-space-size=256",join(process.cwd(),"scripts","project-tool.cjs"),cmd],signal,cwd,baseEnv(),input);
  const result=JSON.parse(text);
  if(result.error) throw new Diagnostic("TypeScript 建置失敗 "+String(result.error).slice(0,1200));
  return result;
}

async function versions(root:string) {
  return (await readdir(root).catch(()=>[] as string[])).filter(n=>/^[0-9.]+$/.test(n)).sort((a,b)=>b.localeCompare(a,"en",{numeric:true}));
}
export async function msvc(signal:AbortSignal) {
  const pf=process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const which=join(pf,"Microsoft Visual Studio","Installer","vswhere.exe");
  if(process.platform!=="win32" || !existsSync(which)) return;
  const installs=await run(which,["-products","*","-requires","Microsoft.VisualStudio.Component.VC.Tools.x86.x64","-property","installationPath","-utf8"],signal,process.cwd(),baseEnv());
  const sdk=join(pf,"Windows Kits","10");
  const ver=(await versions(join(sdk,"Include"))).find(v=>existsSync(join(sdk,"Lib",v,"um","x64","user32.lib")) && existsSync(join(sdk,"Include",v,"ucrt","stdio.h")));
  if(!ver) return;
  for(const root of installs.trim().split(/\r?\n/).filter(Boolean)) {
    const base=join(root,"VC","Tools","MSVC");
    for(const v of await versions(base)) {
      const vc=join(base,v), bin=join(vc,"bin","Hostx64","x64");
      const cl=join(bin,"cl.exe");
      if(!existsSync(cl)) continue;
      const PATH=[bin,join(sdk,"bin",ver,"x64"),join(process.env.SystemRoot!,"System32")].join(";");
      const INCLUDE=[join(vc,"include"),...["ucrt","shared","um","winrt"].map(x=>join(sdk,"Include",ver,x))].join(";");
      const LIB=[join(vc,"lib","x64"),...["ucrt","um"].map(x=>join(sdk,"Lib",ver,x,"x64"))].join(";");
      return {cl,env:{...baseEnv(),PATH,INCLUDE,LIB,VSLANG:"1033"},version:v};
    }
  }
}

export async function build(f:Flow,signal:AbortSignal) {
  const recipe=f.project!.recipe;
  const code=await sourceFor(f);
  const [src,out]=names(recipe);
  // A new directory on each retry avoids stale compiler output.
  const dir=f.taskId+"-"+randomUUID();
  const cwd=folder(dir);
  await mkdir(cwd);
  await verifyPath(cwd);
  await writeFile(join(cwd,src),code,{flag:"wx"});
  let compiler="TypeScript ES2020";
  if(recipe==="typescript") {
    const compiled=await script("compile",{code},signal,cwd);
    await writeFile(join(cwd,out),compiled.js,{flag:"wx"});
  } else {
    const tools=await msvc(signal);
    if(!tools) throw Error("需要 Windows、Visual Studio C++ x64 建置工具與 Windows SDK。");
    compiler="MSVC "+tools.version+" x64";
    await run(tools.cl,["/nologo","/W4","/WX","/O2","/MT","/EHsc","/std:c++17","/utf-8","/Fe:app.exe","main.cpp","user32.lib","gdi32.lib","comctl32.lib","/link","/SUBSYSTEM:WINDOWS","/DYNAMICBASE","/NXCOMPAT","/INCREMENTAL:NO"],signal,cwd,tools.env);
  }
  const bytes=await readFile(join(cwd,out));
  const output:Output={...f.output!,dir,binaryHash:digest(bytes)};
  return {output,log:compiler+" 建置成功 · "+out+" · "+bytes.length+" bytes\nSHA-256 "+output.binaryHash};
}

const suite=z.array(z.object({input:z.unknown(),expected:z.unknown()}).strict()).min(2).max(12);
export function casesFrom(body:string) {
  try {
    const cases=suite.parse(JSON.parse(block(body,"json")));
    if(cases.some(c=>!("input" in c && "expected" in c)) || new Set(cases.map(c=>JSON.stringify(c.input))).size<2) throw Error();
    return JSON.stringify(cases);
  } catch { throw new Diagnostic("請提供 2 至 12 組不同輸入的 JSON 陣列，每組包含 input、expected。"); }
}

async function files(f:Flow) {
  const {dir,binaryHash}=f.output!;
  const [src,out]=names(f.project!.recipe);
  const source=await sourceFor(f);
  const binary=await checked(join(folder(dir),out),binaryHash);
  return {src,out,source,binary};
}
export async function testBuild(f:Flow,signal:AbortSignal) {
  const {binary}=await files(f);
  if(f.project!.recipe==="win32") {
    const pe=binary.length>=64 ? binary.readUInt32LE(60) : 0;
    if(!pe || pe+240>binary.length || binary.readUInt16LE()!==0x5a4d || binary.readUInt32LE(pe)!==0x4550 ||
      binary.readUInt16LE(pe+4)!==0x8664 || binary.readUInt16LE(pe+24)!==0x20b || binary.readUInt16LE(pe+92)!==2 ||
      binary.readUInt32LE(pe+40)===0 || binary.readUInt32LE(pe+144)===0 || !binary.toString("latin1").match(/user32\.dll/i)) {
      throw new Diagnostic("PE 格式、x64、GUI、入口點或 Windows UI 匯入檢查未通過。");
    }
    return "PE 格式、x64、GUI 子系統、入口點、匯入表與 USER32 檢查通過。未執行 EXE，視窗功能尚未實測。";
  }
  const cases=JSON.parse(f.tests!);
  const {failures}=await script("test",{js:binary.toString("utf8"),cases},signal,folder(f.output!.dir));
  if(!Array.isArray(failures)) throw Error("無法讀取測試結果。");
  if(failures.length) throw new Diagnostic("QuickJS 測試失敗（案例編號、實際結果）"+JSON.stringify(failures).slice(0,1500));
  return "QuickJS 隔離測試 "+cases.length+"/"+cases.length+" 通過。";
}
export async function pack(f:Flow) {
  const {src,out,source,binary}=await files(f);
  const readme=["# "+out,"",f.checks, "SHA-256 "+f.output!.binaryHash,
    f.project!.recipe==="win32" ? "Windows x64 GUI. Unsigned executable. Review source before running." :
      "CommonJS module. Call require('./main.js').solve(input). See tests.json for inputs and expected results."].join("\n");
  const data=zipSync({[src]:strToU8(source),[out]:binary,"README.md":strToU8(readme),
    ...(f.tests?{"tests.json":strToU8(f.tests)}:{})},{level:5});
  const title=f.taskId+"-"+randomUUID()+".zip";
  const sha256=digest(Buffer.from(data));
  await writeFile(join(deliveryRoot(),title),data,{flag:"wx"});
  return {title,sha256};
}
