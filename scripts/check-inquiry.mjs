import {strict as assert} from 'node:assert'
import fs from "node:fs";
import path from "node:path";
import {setTimeout as pause} from "node:timers/promises";
let step=0
export function inquiryReply({format,messages}) {
 const p=messages[0].content
 const k=format?.properties??{}
 let result
 const subject=p.split("調查目標：").at(-1).split("\n本輪已查：")[0];
 if(k.tool&&subject.includes("FILTERCASE")){
   const steps=JSON.parse(p.split("本輪已查：").at(-1).split("。尚缺")[0]);
   result=steps.length?{tool:"finish"}:{tool:"search_code",terms:["_edge"],filter:"Models/"};
 }
 else if(k.tool&&subject.includes("TRACECASE"))result={tool:"finish"};
 else if(k.tool&&subject.includes("VERIFYBUILD")){
   const steps=JSON.parse(p.split("本輪已查：").at(-1).split("。尚缺")[0]);
   const query=[
    {tool:"search_code",terms:["RenderBody"]},
    {tool:"list_directory",path:"Models"},
    {tool:"read_context",path:"Body.cpp",line:1},
    {tool:"read_file",path:"Body.cpp",line:2}
   ][steps.filter(e=>e.tool!=="read_project").length];
   result=query??{tool:"finish"};
 }
 else if(k.tool&&subject.includes("AUTOBATCH")){
   result=p.includes('"tool":"search_code"')&&p.includes("本輪已查：[{")?{tool:"finish"}:{tool:"search_code",terms:["BULK"]};
 }
 else if(k.tool&&subject.includes("BOUNDED")){
   const steps=JSON.parse(p.split("本輪已查：").at(-1).split("。尚缺")[0]);
   result={tool:"read_context",path:"Demo.cpp",line:steps.length+1};
 }
 else if(k.tool&&subject.includes("REPEATED"))result={tool:"search_code",terms:["RARE"]};
 else if(!k.tool&&p.includes("本次是單人唯讀調查")){
   const evidence=p.split("本輪地端唯讀調查。").at(-1);
   const latest=p.split("使用者本輪問題：").at(-1).split("本輪地端唯讀調查。")[0];
   if(latest.includes("FILTERCASE")){
    const selected=JSON.parse(evidence.split("\n").find(line=>line.startsWith('{"id":')));
    result=(latest.includes("重新檢視")?evidence.includes("ZZ.h"):selected.hits[0]?.file.endsWith("ZZ.h"))&&!evidence.includes("outside.h")&&selected.matched===66&&selected.total===156
      ?"ZZ.h L1":"filter failed";
   }else if(latest.includes("TRACECASE")){
    result=evidence.includes("worker->LoadModels")&&evidence.includes("Worker::LoadModels")&&
      evidence.includes("ImportScene")&&evidence.includes("未重新驗證")?"trace ok":"trace failed";
   }else if(evidence.includes("達本次查證步數上限"))result="bounded";
   else if(evidence.includes("重複查詢，已停止"))result="no duplicates";
   else if(evidence.includes("接續")&&evidence.includes('"tool":"continue_scan"')&&evidence.includes('"total":2,'))result="continued";
   else if(evidence.includes("Build.vcxproj")&&evidence.includes("ExcludedFromBuild")&&evidence.includes("Body.cpp")&&
    evidence.includes("跨頁選取")&&evidence.includes("已查 7 步")&&evidence.includes("x64.Build.0")&&evidence.includes("Win32.Build.0")&&evidence.includes('"parent":{"line":4')&&evidence.includes('"direct":5')&&
    !evidence.includes("test-secret-value")&&evidence.includes("不可引用"))result="verified";
   else result="incomplete";
   return Response.json({model:'fixture',message:{content:result},done:true});
 }
 else if(k.tool)result=step++===0?{tool:"search_code",terms:["HIT"]}:step===2?{tool:"get_more_results",id:JSON.parse(p.split("\n").at(-1)).id,page:3}:{tool:"finish"}
 else if(k.mode)result={mode:"answer",text:p.includes("HIT 101")?"read 101":"failed"}
 else if(k.participants)result={participants:[1,2],references:[],reason:'check'}
 else if(k.draft)result={draft:"check",requests:[],evidence:[],...(k.terms?{terms:["HIT","RARE","MISSING","0x0100"],investigator:2}:{})}
 else if(k.requests)result={text:"done",requests:[]}
 else if(k.position)result={position:"agree",reason:"ok",question:"",target:0}
 else if(k.resolution)result={resolution:"done",reason:"ok",risks:"none",next:"done",rulings:{},decisions:[]}
 else if(k.brief)result={brief:"test",question:"which?"}
 return Response.json({model:'fixture',message:{content:JSON.stringify(result)},done:true})
}

export async function checkInquiry(request) {
  const call=(action,fields={})=>request({action,...fields})
  const root=fs.mkdtempSync(path.join(process.cwd(),"tmp-inquiry-"));
  const file=path.join(root,'Demo.cpp');
  fs.writeFileSync(file,Array.from({length:101},(_,i)=>"HIT "+(i+1)).join("\n"))
  fs.writeFileSync(path.join(root,"ZedCase.cpp"),"// note\nRARE()\n0x01000000\n0x0100")
  fs.writeFileSync(path.join(root,"Legacy.h"),Buffer.from("a4a4a4e5","hex"))
  fs.writeFileSync(path.join(root,"Build.vcxproj"),"Win32\n<SkinMesh/>")
  fs.writeFileSync(path.join(root,".private.cpp"),"HIT")
  fs.writeFileSync(path.join(root,"password.cpp"),"HIT")
  fs.writeFileSync(path.join(root,"Large.cpp"),"BULK 0x0100\n".repeat(60)+"BULK\n".repeat(39942))
  fs.mkdirSync(path.join(root,"Models"))
  fs.mkdirSync(path.join(root,"Models","Sub"))
  fs.writeFileSync(path.join(root,"Models","Sub","Model.h"),"#include \"RenderBody.h\"")
  fs.writeFileSync(path.join(root,"Models","Body.cpp"),"void RenderBody::load(){}\npassword=\"test-secret-value\";")
  fs.writeFileSync(path.join(root,"A.md"),"RenderBody documentation\n".repeat(95))
  fs.writeFileSync(path.join(root,"AA.h"),'#include "outside.h" // _edge\n'.repeat(90));
  fs.writeFileSync(path.join(root,"Models","Noise.cpp"),"#define new DEBUG_EDGE\n".repeat(65));
  fs.writeFileSync(path.join(root,"Models","ZZ.h"),'#include "_edge/Worker.h"');
  fs.writeFileSync(path.join(root,"Models","Worker.cpp"),"void Worker::LoadModels() {\nImportScene();\n}");
  fs.writeFileSync(path.join(root,"Models","Caller.cpp"),"worker->LoadModels();");
  fs.writeFileSync(path.join(root,"Models.vcxproj"),'<ClCompile Include="Models/Worker.cpp" />');
  const guid="{FEA1A36E-C6F3-4224-B745-FA65B42BB364}";
  fs.appendFileSync(path.join(root,"Build.vcxproj"),"\n<ProjectGuid>"+guid+"</ProjectGuid>\n<ClCompile Include=\"RenderBody.cpp\">\n<ExcludedFromBuild>true</ExcludedFromBuild>\n</ClCompile>")
  fs.writeFileSync(path.join(root,"Example.sln"),guid+".Debug|x64.Build.0 = Debug|x64\n"+guid+".Debug|Win32.Build.0 = Debug|Win32")
  const name="唯讀查證-"+Date.now()
  const {roomId,projectId}=await call("project",{name,command:"new",roots:[root],investigate:true})
  try{
  const manual=(tool,args={})=>call("inquiry",{roomId,query:{tool,...args}})
  const result=await manual("search_code",{terms:["HIT"]})
  assert.equal(result.total,101)
  assert.equal(result.provided,40)
  const get=(page,filter)=>call("inquiry",{roomId,id:result.id,page,filter})
  assert.equal((await get(3)).hits.at(-1).line,101)
  assert.equal((await get(1,"HIT 101")).matched,1)
  assert.equal((await manual("search_code",{terms:["中文"]})).total,1)
  const windows=await manual("read_project",{terms:["Win32"]});
  assert.equal(windows.total,2);
  assert.deepEqual(windows.hits.map(h=>path.basename(h.file)).sort(),["Build.vcxproj","Example.sln"]);
  assert.equal((await manual("read_context",{path:"Demo.cpp",line:100})).hits[0].line,92)
  assert.equal((await manual("read_file",{path:"../Demo.cpp"})).total,0)
  assert.equal((await manual("find_files",{terms:["Demo"]})).total,1)
  const bulk=await manual("search_code",{terms:["BULK"]})
  assert.equal(bulk.total,40000)
  assert.equal(bulk.limited,true)
  const more=await manual("continue_scan",{id:bulk.id});assert.equal(more.total,2)
  console.log("pagination, filters, encodings, project files, exclusions and 40002-line continuation passed")
  const agents=[]
  for(const [name,role] of [["Pat","pm"],["Lee","engineer"]]){
   const {id}=await call("member",{roomId,projectId,name,roles:[role],provider:"ollama",model:"fixture",ollamaHost:"192.168.10.25",notes:"",status:"active"})
   agents.push({id,source:"Ollama · fixture @ 192.168.10.25"})
  }
  assert.deepEqual((await call("health",{projectId})).hosts.map(h=>h.ollamaHost),["192.168.10.25"])
  const ask=await call("send",{roomId,body:"請搜尋 HIT",auto:true,targets:[agents[0]]})
  const reply=await call("reply",{roomId,messageId:ask.id,agentId:agents[0].id})
  assert.equal(reply.body,"read 101")
  console.log("Agent search and autonomous page 3 passed")
  const investigate=async (body,agent=agents[0])=>{
   const msg=await call("send",{roomId,body,investigate:true,targets:[agent]});
   const response=await call("reply",{roomId,messageId:msg.id,agentId:agent.id});
   const current=await call("load",{roomId});
   const event=current.messages.find(m=>m.id===msg.id).replyLog.at(-1);
   return {answer:response.body,log:event.detail,ids:event.inquiryIds};
  };
  const deep=await investigate("VERIFYBUILD 請查正在使用的 RenderBody 目錄、建置及呼叫流程");
  assert.equal(deep.answer,"verified",deep.log);
  assert.match(deep.log,/自動補查 · 建置設定/);
  assert.match(deep.log,/跨頁選取/);
  const exclusion=await manual("read_project",{terms:["ExcludedFromBuild"]});
  assert.equal(exclusion.hits[0].parent.line,4);
  assert.match(exclusion.hits[0].parent.text,/RenderBody\.cpp/);
  const listing=await manual("list_directory",{path:"Models"});
  assert(!listing.hits.some(h=>h.file.endsWith("Models.vcxproj")));
  assert.deepEqual(listing.directory,{direct:5,files:6,folders:2});
  const filtered=await investigate("FILTERCASE _edge");
  assert.equal(filtered.answer,"ZZ.h L1",filtered.log);
  assert.match(filtered.log,/總命中 156 · 篩選後 66 · 候選 66 · 送入 \d+/);
  const recheck=await investigate("FILTERCASE 重新檢視之前的 _edge");
  assert.match(recheck.log,/舊引用複查 · 同版 1 行 · 送入 1 行 · ZZ.h:1/);
  const second=await investigate("FILTERCASE 重新檢視之前的 _edge",agents[1]);
  assert.equal(filtered.ids.length,1);
  assert.deepEqual(second.ids,filtered.ids,"reuse the same cached search");
  assert.match(second.log,/舊引用複查 · 同版 0 行/,"other member's answer is not history");
  const secondReview=await investigate("FILTERCASE 重新檢視之前的 _edge",agents[1]);
  assert.match(secondReview.log,/舊引用複查 · 同版 1 行 · 送入 1 行 · ZZ.h:1/);
  fs.appendFileSync(path.join(root,"Models","ZZ.h"),"\n// changed");
  const changed=await investigate("FILTERCASE 重新檢視之前的 _edge");
  assert.match(changed.log,/已變更或無法讀取，舊引用未驗證/);
  const trace=await investigate("TRACECASE 重新檢視目前使用中的 Models 程式碼，檢查呼叫流程");
  assert.equal(trace.answer,"trace ok",trace.log);
  assert.match(trace.log,/自動補查 · 前後文/);
  assert.match(trace.log,/Caller\.cpp L1/);
  assert.match(trace.log,/Worker\.cpp L1, 2/);
  console.log("Filtered cross-page ranking, scoped prior citations, changed files and static call tracing passed");
  const batch=await investigate("AUTOBATCH");
  assert.equal(batch.answer,"continued",batch.log);
  assert.match(batch.log,/自動補查 · 接續掃描/);
  assert.equal((await investigate("REPEATED")).answer,"no duplicates");
  const bounded=await investigate("BOUNDED");
  assert.equal(bounded.answer,"bounded",bounded.log);
  assert.match(bounded.log,/已查 6 步（上限 6）/);
  console.log("Build and source coverage, cross-page ranking, continuation, duplicate and adaptive stops passed");
  await call("coordinate",{roomId,topic:path.basename(root)+" ZedCase",command:"start",trigger:"manual",liveSearch:true,policyRevision:0,host:agents[0]})
  const load=()=>call('load',{roomId})
  for(let i=0;i<100;i++){if((await load()).coordination.phase!=="running")break;await pause(150)}
  const c=(await load()).coordination
  assert.equal(c.phase,'done',c.note)
  const [common,rare,missing,version]=c.investigation.result.matches
  assert.deepEqual([common.count,common.provided,common.remaining],[101,20,81])
  assert.deepEqual([rare.count,rare.provided,rare.lines[0].line],[1,1,2])
  assert.match(rare.lines[0].file,/\/ZedCase\.cpp$/)
  assert.deepEqual([missing.count,missing.provided],[0,0])
  assert.deepEqual([version.count,version.provided,version.lines[0].line,version.lines[0].text],[62,19,4,"0x0100"])
  console.log("Per-term evidence across pages and project-specific model hosts passed")
  assert.equal((await load()).workspace.restricted,true)
  await call("openMeeting",{roomId,topic:"test",participants:agents,settings:{mode:"team",host:"",min:2,max:3,target:2,calls:40,repairs:2}})
  for(let i=0;i<90;i++){if((await load()).meeting.phase!=="running")break;await pause(150)}
  const m=(await load()).meeting
  assert.equal(m.phase,"question",m.note)
  fs.appendFileSync(file,"\nupdated")
  assert.equal((await get(1)).changed,true)
  fs.appendFileSync(path.join(root,"Large.cpp"),"\nnew-data");
  await request({action:"inquiry",roomId,query:{tool:"continue_scan",id:bulk.id}},409);
  const updated=await manual("search_code",{terms:["updated"]});
  assert.equal(updated.hits[0].line,102);
  console.log("coordination, discussion, local boundary, stale evidence passed")
  }finally{
   for(const [i,command] of ["archive","delete"].entries())await call('project',{command,id:projectId,name,revision:i,confirmId:projectId})
   for(const file of ["AA.h","Models.vcxproj","Models/Noise.cpp","Models/ZZ.h","Models/Worker.cpp","Models/Caller.cpp","Models/Body.cpp","Models/Sub/Model.h","A.md","Example.sln"])fs.unlinkSync(path.join(root,file))
   fs.rmdirSync(path.join(root,"Models/Sub"));fs.rmdirSync(path.join(root,"Models"))
   for(const filename of ["Demo.cpp","ZedCase.cpp","Legacy.h","Build.vcxproj",".private.cpp","password.cpp","Large.cpp"])fs.unlinkSync(path.join(root,filename))
   fs.rmdirSync(root)
  }
}
