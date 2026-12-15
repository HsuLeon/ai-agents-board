import {strict as assert} from 'node:assert'
import fs from "node:fs";
import path from "node:path";
import {setTimeout as pause} from "node:timers/promises";
let step=0
export function inquiryReply({format,messages}) {
 const p=messages[0].content
 const k=format?.properties??{}
 let result
 if(k.tool)result=step++===0?{tool:"search_code",terms:["HIT"]}:step===2?{tool:"get_more_results",id:JSON.parse(p.split("\n").at(-1)).id,page:3}:{tool:"finish"}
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
  assert.equal((await manual("read_project",{terms:["Win32"]})).total,1)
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
  console.log("coordination, discussion, local boundary, stale evidence passed")
  }finally{
   for(const [i,command] of ["archive","delete"].entries())await call('project',{command,id:projectId,name,revision:i,confirmId:projectId})
   for(const filename of ["Demo.cpp","ZedCase.cpp","Legacy.h","Build.vcxproj",".private.cpp","password.cpp","Large.cpp"])fs.unlinkSync(path.join(root,filename))
   fs.rmdirSync(root)
  }
}
