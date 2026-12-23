let failContext=true;
let reportTimeouts=2;
let firstTimeout=true;
async function coordinateReply(prompt){
  const stage=prompt.split(" · ")[1];
  const data=JSON.parse(prompt.split("\n")[3]);
  const topic=data.協調目標;
  if(topic==="report-timeout"&&stage==="report"&&reportTimeouts>0){
    reportTimeouts--;
    throw new DOMException("test","TimeoutError");
  }
  if(topic==="recover-timeout"&&stage==="plan"&&firstTimeout){
    firstTimeout=false;
    throw new DOMException("test","TimeoutError");
  }
  if(topic==="timeout-case" && stage==="plan")throw new DOMException("test", "TimeoutError");
  const actor=Number(prompt.match(/你是 (\d+) 號/)[1]);
  if(topic.includes("CLOUD")&&/NEVER-SEND/.test(prompt))throw Error("private context exposed");
  if(stage==="select"){
    if(topic.includes("slow"))await new Promise(resolve=>setTimeout(resolve,1000));
    if(topic.includes("retry-format")&&!prompt.includes("自動重試一次"))return {};
    return {participants:data.成員.slice(0,topic.includes("subset")?3:4).map(m=>m.編號),
      references:topic.includes("subset")?data.最近群組問答.slice(0,1):data.引用原文.map(m=>m.id),reason:"依發言選人"};
  }
  const evidence=data.引用原文.slice(0,1).map(m=>m.id);
  if(topic.includes("CLOUD")&&data.共同閱讀紀錄)throw Error("private reading record exposed");
  if(topic.includes("READING")){
    const reading=data.共同閱讀紀錄;
    if(!reading||!reading.分段目錄節錄.some(s=>s.includes("index.ts"))||
      !reading.成員.some(m=>m.有同版報告)||!reading.成員.some(m=>!m.有同版報告)||
      !prompt.includes("同版個人筆記節錄"))throw Error("missing reading context");
  }
  if(topic.includes("READING")&&stage!=="plan"&&!data.檢索結果)throw Error("missing shared evidence");
  if(stage==="plan")return {evidence,investigator:2,terms:["oldValue","OLDVALUE","LiveOnlyMarker"],draft:"第一版",requests:[{target:2,question:"有何風險？"},{target:2,question:"有何對策？"}]};
  if(stage==="exchange")return {text:"建議先測試 "+actor,requests:actor===2&&data.成員.length>=3?[{target:3,question:"怎麼驗證？"}]:[]};
  if(stage==="revise")return {evidence,draft:prompt.includes("建議先測試 3")?"加入驗證":"缺少意見",requests:[]};
  if(stage==="confirm"){
    if(data.前次紀錄.some(t=>t.立場&&t.輪===Number(prompt.match(/第 (\d+) 輪/)[1])))throw Error("votes exposed");
    const dissent=topic.includes("dissent")&&actor===2;
    const follow=dissent&&topic.includes("ask");
    return {position:dissent?"conditional":"agree",reason:"先驗證相容性",
      target:follow?3:0,question:follow?"測試涵蓋哪些平台？":""};
  }
  const rulings=Object.fromEntries(data.需要裁決.map(key=>[key,{action:"accept",reason:"納入相容性驗證"}]));
  if(topic.includes("omit")&&!prompt.includes("自動重試一次"))return {resolution:"錯誤",reason:"缺項",risks:"無",next:"無",rulings:{},decisions:[]};
  return {items:topic.includes("派工草案")?[1,2].map(owner=>({owner,deliverable:"查證 "+owner,acceptance:"提供行號",prerequisite:"無"})):[],
    resolution:"先做原型",reason:"成本較低",risks:"需要驗證",next:"規劃相容性測試",rulings,
    decisions:topic.includes("cost")?[{category:"cost",question:"是否核准採購測試設備？"}]:[]};
}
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
    if(input.startsWith("自主判斷"))input=JSON.stringify({mode:"answer",text:input.includes("公用資訊")&&!input.includes("NEVER-SEND")?"雲端核准資料":"失敗"});
    if(input.startsWith("主持人協調 · "))input=JSON.stringify(await coordinateReply(input));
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
const published=new Set();
const originalFetch = global.fetch;
let fail = true;
let retryReport=true;
global.fetch = async (url, init) => {
  if(String(url).startsWith("http://board-notify.invalid/")){
    if(String(url).endsWith("/publish")){
      const event=JSON.parse(JSON.parse(init.body).payload);
      if(!event.eventId || "reason" in event)throw Error("invalid wake signal");
      if(!published.has(event.eventId)){
        published.add(event.eventId);
        return new Response("",{status:503});
      }
      return Response.json({routed:true});
    }
    return Response.json({});
  }
  if(String(url).endsWith(":11434/api/tags")){
    const host=new URL(url).hostname;
    if(host==="10.0.0.9")return new Response("",{status:503});
    const models=[{name:"test-model"}];
    if(host==="192.168.10.25")models.push({name:"fixture"});
    if(host==="192.168.10.24")models.push({name:"second-only"},{name:"fake-cloud"},{name:"remote",remote_host:"example"});
    return Response.json({models});
  }
  if (!String(url).endsWith(":11434/api/chat")) return originalFetch(url,init);
  const body=JSON.parse(init.body);
  if(body.stream!==true)throw Error("Expected all Ollama requests to stream");
  const emitReply=part=>Response.json({...part,done:true,prompt_eval_count:100,eval_count:20});
  if(body.model==="fixture")return (await import("./check-inquiry.mjs")).inquiryReply(body);
  const prompt = body.messages[0].content;
  if(prompt.includes("CTX-LATEST")&&(body.options?.num_ctx!==16384||prompt.includes("PREVIOUS-0")||prompt.includes("not-a-real-credential")||!prompt.includes("getToken()")))throw Error("context or masking failure");
  if(prompt.startsWith("你是")&&prompt.includes("只決定下一步唯讀查證")&&prompt.includes("SINGLE-LOOKUP")){
    const query=prompt.includes("new.cpp")?{tool:"finish"}:{tool:"search_code",terms:["LiveOnlyMarker"]};
    return emitReply({message:{content:JSON.stringify(query)}});
  }
  if(prompt.includes("本次是單人唯讀調查")&&prompt.includes("SINGLE-LOOKUP")){
    if(!prompt.includes("new.cpp")||prompt.includes("test-fixture-only"))throw Error("wrong source or secret");
    return emitReply({message:{content:"new.cpp verified"},done:true});
  }
  if(prompt.startsWith("自主判斷")){
    if(!body.format||!body.stream)throw Error("missing schema");
    const current=prompt.split("本次問題\n").at(-1).split("\n只輸出 JSON")[0];
    const decision=current.includes("team-choice")?{mode:"coordinate",text:"需要交叉確認"}:{mode:"answer",text:"回答一次",reason:"已有足夠資訊"};
    return emitReply({message:{content:current.includes("bad-intent")?"broken":JSON.stringify(decision)}});
  }
  if(prompt.startsWith("主持人協調 · ")){
    if(!body.stream||!body.format)throw Error("Expected structured stream");
    if(failContext && prompt.includes("qa-context-400") && prompt.split(" · ")[1]==="exchange" && /你是 3 號/.test(prompt)){
      failContext=false;
      return Response.json({error:"input length 16985 exceeds context length 16384 INTERNAL"},{status:400});
    }
    const content=JSON.stringify(await coordinateReply(prompt));
    return new Response([
      {message:{thinking:"private reasoning"},done:false},
      {message:{content:content.slice(0,4)},done:false},
      {message:{content:content.slice(4)},done:true}
    ].map(row=>JSON.stringify(row)).join("\n"));
  }
  if(!body.format&&!prompt.startsWith("團隊討論 · ")&&!prompt.startsWith("僅提出修改建議")&&!prompt.includes("現在只完成這一步")){
    const text=prompt.includes("HOST-CHECK")?new URL(url).hostname:prompt.startsWith("會中提問 · ")?prompt.split("\n")[0]+" 已回答":"串流完成";
    const encoder=new TextEncoder();
    return new Response(new ReadableStream({
      async start(out){
        const emit=part=>out.enqueue(encoder.encode(JSON.stringify(part)+"\n"));
        emit({message:{thinking:"不公開的內容"},done:false});
        emit({message:{content:text.slice(0,2)},done:false});
        if(prompt.includes("STREAM-CHECK"))await new Promise(resolve=>{
          const timer=setTimeout(resolve,800);
          init.signal.addEventListener("abort",()=>{clearTimeout(timer);resolve();},{once:true});
        });
        if(init.signal.aborted){out.error(init.signal.reason);return;}
        emit({message:{content:text.slice(2)},done:true,prompt_eval_count:120,eval_count:4});
        out.close();
      }
    }),{headers:{"Content-Type":"application/x-ndjson"}});
  }
  if(prompt.startsWith("會中提問 · "))return emitReply({message:{content:prompt.split("\n")[0]+" 已回答"}});
  if(prompt.startsWith("會前準備 · ")) {
    const {format}=JSON.parse(init.body);
    if(prompt.includes("hold-for-pause")){
      init.signal.throwIfAborted();
      await new Promise(resolve=>init.signal.addEventListener("abort",resolve,{once:true}));
    }
    if(prompt.includes("delayed-reader"))await new Promise(resolve=>setTimeout(resolve,350));
    if(prompt.includes("reader-failure")&&prompt.includes("你是 ENGINEER"))return emitReply({message:{content:"{}"}});
    const report=prompt.startsWith("會前準備 · 就緒報告");
    if(report&&prompt.includes("report-retry")&&prompt.includes("你是 ENGINEER")&&retryReport){
      retryReport=false;
      return emitReply({message:{content:'{"summary":"摘要","questions":"","ready":true}'}});
    }
    const data=report?{summary:"理解來源",findings:prompt.includes("report-retry")?"已檢查程式與文件".repeat(110):"已檢查程式與文件",questions:"目前無",ready:true}:
      Object.fromEntries(format.required.map(k=>[k,"完成分段 "+k]));
    return emitReply({message:{content:JSON.stringify(data)}});
  }
  if(prompt.startsWith("僅提出修改建議"))return emitReply({message:{content:JSON.stringify({edits:[{find:"oldValue",replace:"newValue"}]})}});
  if(prompt.startsWith("團隊討論 · ")) {
    const [header,actor]=prompt.split("\n");
    const round=Number(header.match(/第 (\d+)/)[1]);
    const answer=content=>emitReply({message:{content:typeof content==="string"?content:JSON.stringify(content)}});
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
    return emitReply({message:{content}});
  }
  if (prompt.includes("stop-check")) await new Promise(resolve=>setTimeout(resolve,900));
  if (prompt.includes("fail-check") && fail) {fail = false;return new Response("",{status:503});}
  if (stage.includes("逐項核對") && !prompt.includes("reverified")) {
    return emitReply({message:{content:"UNVERIFIED test"}});
  }
  if(prompt.includes("fail-check")&&stage.includes("審核最新")&&!prompt.includes("token = getToken()"))throw Error("source statement missing during review");
  const revise = stage.includes("審核最新") && !prompt.includes("REVISE test");
  return emitReply({message:{content:revise?"REVISE test":prompt.includes("fail-check")?"PASS integration test token = getToken();":"PASS integration test"}});
};
