// Capture only the synthetic CLI used by the isolated test database.
const cp=require("node:child_process");
const originalExec=cp.execFile;
cp.execFile=function(file,args,options,cb){
  if(file!=="aab-test-claude-stub")return originalExec.apply(this,arguments);
  const stdin=new (require("node:stream").PassThrough)();
  let input="";
  stdin.on("data",chunk=>input+=chunk);
  stdin.on("end",async()=>{
    if(args[0]==="auth")await new Promise(resolve=>setTimeout(resolve,500));
    if(input.startsWith("會前準備 · 閱讀分段"))input=JSON.stringify(Object.fromEntries(JSON.parse(input.split("\n").at(-2)).map(x=>[x.id,"模擬閱讀"])));
    if(input.startsWith("會前準備 · 就緒報告"))input=JSON.stringify({summary:"摘要",findings:"具體發現",questions:"",ready:true});
    if(input.startsWith("團隊討論 · "))input=input.startsWith("團隊討論 · 獨立表決")
      ?JSON.stringify([1,2].map(option=>({option,vote:"yes",reason:"充分"}))):"模擬討論";
    cb(null,JSON.stringify(args[0]==="auth"?
    {loggedIn:true,authMethod:"claude.ai",apiProvider:"firstParty"}:{result:input}),"");
  });
  return {stdin};
};
require("node:module").syncBuiltinESMExports();
// Used only by the isolated Next process spawned for --dispatch.
const originalFetch = global.fetch;
let fail = true;
let retryReport=true;
global.fetch = async (url, init) => {
  if (String(url).endsWith(":11434/api/tags")) return Response.json({models:[{name:"test-model"}]});
  if (!String(url).endsWith(":11434/api/chat")) return originalFetch(url,init);
  const prompt = JSON.parse(init.body).messages[0].content;
  if(JSON.parse(init.body).stream){
    const text=prompt.startsWith("會中提問 · ")?prompt.split("\n")[0]+" 已回答":"串流完成";
    const encoder=new TextEncoder();
    return new Response(new ReadableStream({
      async start(out){
        const emit=part=>out.enqueue(encoder.encode(JSON.stringify(part)+"\n"));
        emit({message:{thinking:"不公開的內容"},done:false});
        emit({message:{content:text.slice(0,2)},done:false});
        if(prompt.includes("STREAM-CHECK"))await new Promise(resolve=>setTimeout(resolve,800));
        emit({message:{content:text.slice(2)},done:true});
        out.close();
      }
    }),{headers:{"Content-Type":"application/x-ndjson"}});
  }
  if(prompt.startsWith("會中提問 · "))return Response.json({message:{content:prompt.split("\n")[0]+" 已回答"}});
  if(prompt.startsWith("會前準備 · ")) {
    const {format}=JSON.parse(init.body);
    if(prompt.includes("delayed-reader"))await new Promise(resolve=>setTimeout(resolve,350));
    if(prompt.includes("reader-failure")&&prompt.includes("你是 ENGINEER"))return Response.json({message:{content:"{}"}});
    const report=prompt.startsWith("會前準備 · 就緒報告");
    if(report&&prompt.includes("report-retry")&&prompt.includes("你是 ENGINEER")&&retryReport){
      retryReport=false;
      return Response.json({message:{content:'{"summary":"摘要","questions":"","ready":true}'}});
    }
    const data=report?{summary:"理解來源",findings:prompt.includes("report-retry")?"已檢查程式與文件".repeat(110):"已檢查程式與文件",questions:"目前無",ready:true}:
      Object.fromEntries(format.required.map(k=>[k,"完成分段 "+k]));
    return Response.json({message:{content:JSON.stringify(data)}});
  }
  if(prompt.startsWith("僅提出修改建議"))return Response.json({message:{content:JSON.stringify({edits:[{find:"oldValue",replace:"newValue"}]})}});
  if(prompt.startsWith("團隊討論 · ")) {
    const [header,actor]=prompt.split("\n");
    const round=Number(header.match(/第 (\d+)/)[1]);
    const answer=content=>Response.json({message:{content:typeof content==="string"?content:JSON.stringify(content)}});
    if(prompt.includes("slow-run")) await new Promise(r=>setTimeout(r,700));
    if(header.includes("釐清需求")) return answer({brief:"需求摘要",question:prompt.includes("need-info")&&!prompt.includes("補充說明")?"請補充規模":""});
    if(header.includes("獨立提案")) return answer(prompt.includes("initial-answer")?"LEAK":"initial-answer "+actor);
    if(header.includes("交叉評論")) return answer(prompt.split("initial-answer").length===5?"review-result":"MISSING");
    if(header.includes("回應與修正")) return answer(prompt.includes("review-result")||prompt.includes("異議原因")?"revised":"MISSING");
    if(header.includes("整理方案")) return answer(["做法一","做法二"].map(title=>({title,method:"詳細做法",pros:"效能",risks:"成本",acceptance:"量測"})));
    if(header.includes("獨立表決")) {
      if(prompt.includes("invalid-ballot")) return answer([{option:1,vote:"yes",reason:"少一票"}]);
      const disagree=actor.includes("REVIEWER")&&(round===3 || prompt.includes("no-consensus"));
      return answer([1,2].map(option=>({option,vote:disagree&&option===2?"conditional":"yes",reason:disagree?"異議原因":"充分"})));
    }
    return answer("請確認主方案及備案");
  }
  const stage = prompt.split("現在只完成這一步").pop();
  if (prompt.includes("tools-check")) {
    let content="PASS test";
    if (stage.includes("完整修正版")) {
      if(prompt.includes("win-check")) content='```cpp\n#include <windows.h>\nint WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int){MessageBoxW(nullptr,L"Test",L"Test",MB_OK); return 0;}\n```';
      else {
        const code=prompt.includes("測試失敗") ? "return input+1" : prompt.includes("建置失敗") ? "return input" : "return typo";
        content="```ts\nexport function solve(input:number){"+code+";}\n```";
      }
    }
    if(stage.includes("請為 solve")) content='```json\n[{"input":1,"expected":2},{"input":-2,"expected":-1}]\n```';
    if(stage.includes("審核最新") && !prompt.includes("本次工作區已核對的原始碼")) content="REVISE missing file";
    return Response.json({message:{content}});
  }
  if (prompt.includes("stop-check")) await new Promise(resolve=>setTimeout(resolve,900));
  if (prompt.includes("fail-check") && fail) {fail = false;return new Response("",{status:503});}
  if (stage.includes("逐項核對") && !prompt.includes("reverified")) {
    return Response.json({message:{content:"UNVERIFIED test"}});
  }
  const revise = stage.includes("審核最新") && !prompt.includes("REVISE test");
  return Response.json({message:{content:revise?"REVISE test":"PASS integration test"}});
};
