// Only fixed commands from project-tools.ts may start this process. No host
// function, file system, network or module loader is exposed to the guest.
const fs = require("node:fs");
const { isDeepStrictEqual } = require("node:util");
const input = JSON.parse(fs.readFileSync(0,"utf8"));

function compile() {
  const ts = require("typescript");
  const options = {
    target:ts.ScriptTarget.ES2020, module:ts.ModuleKind.CommonJS, strict:true,
    noEmitOnError:true, skipLibCheck:true, types:[], noResolve:true,
    lib:["lib.es2020.d.ts"]
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile;
  const lib = require("node:path").dirname(ts.getDefaultLibFilePath(options));
  const allowed = name => require("node:path").dirname(name) === lib && /^lib\.[\w.]+\.d\.ts$/.test(require("node:path").basename(name));
  host.readFile = name => name==="main.ts" ? input.code : allowed(name) ? read(name) : undefined;
  host.fileExists = name => name==="main.ts" || allowed(name);
  host.getSourceFile = (name, lang) => {
    const text = host.readFile(name);
    return text===undefined ? undefined : ts.createSourceFile(name,text,lang);
  };
  const app=ts.createProgram(["main.ts"],options,host);
  let js="";
  const result=app.emit(undefined,(name,body)=>{if(name.endsWith(".js")) js=body;});
  if (!js || result.emitSkipped) return {error:result.diagnostics.slice(0,5).map(d=>ts.flattenDiagnosticMessageText(d.messageText," ")).join("\n")||"TypeScript build failed"};
  if(!/exports\.solve\b/.test(js)) return {error:"Missing export function solve(input)"};
  return {js};
}
async function test() {
  const {getQuickJS}=require("quickjs-emscripten");
  const vm=await getQuickJS();
  // Each case gets a fresh VM. Expectations stay on the host.
  const failures=[];
  for (const [i,c] of input.cases.entries()) {
    const runtime=vm.newRuntime();
    runtime.setMemoryLimit(16*1024*1024);
    runtime.setMaxStackSize(384*1024);
    const deadline=Date.now()+400;
    runtime.setInterruptHandler(()=>Date.now()>deadline);
    const ctx=runtime.newContext();
    try {
      const expr="const exports={};\n"+input.js+"\n;JSON.stringify(exports.solve(JSON.parse("+JSON.stringify(JSON.stringify(c.input))+")))";
      const r=ctx.evalCode(expr);
      if(r.error){r.error.dispose(); failures.push([i+1,"exception or timeout"]);continue;}
      let raw;
      try { raw=ctx.getString(r.value); } finally { r.value.dispose(); }
      if (raw.length>65536 || !isDeepStrictEqual(JSON.parse(raw),c.expected)) failures.push([i+1,raw.slice(0,180)]);
    } catch {failures.push([i+1,"invalid result"]);}
    finally {ctx.dispose();runtime.dispose();}
  }
  return {failures};
}
(async()=>{
  const result=process.argv[2]==="compile"?compile():await test();
  process.stdout.write(JSON.stringify(result));
})().catch(()=>{ process.exitCode=1; });
