import assert from "node:assert/strict";
import {mkdir,mkdtemp,readFile,writeFile,symlink} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {join,resolve} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {zipSync,strToU8} from "fflate";
import {decisionGoal,defaults} from "../src/lib/meeting.ts";

function pdf() {
  const stream="BT /F 12 Tf 30 70 Td (Workspace verification) Tj ET";
  const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F 4 0 R >> >> /MediaBox [0 0 300 100] /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>","<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream"];
  let text="%PDF-1.4\n",refs="";
  objects.forEach((o,i)=>{refs+=String(text.length).padStart(10,"0")+" 00000 n \n";text+=(i+1)+" 0 obj\n"+o+"\nendobj\n";});
  return text+"xref\n0 6\n0000000000 65535 f \n"+refs+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+text.length+"\n%%EOF\n";
}

export async function testSpace(call,roster) {
  await mkdir("tmp",{recursive:true});
  const parent=await mkdtemp(resolve("tmp","source-"));
  const dir=join(parent,"Demo");
  await mkdir(dir);
  const src=join(dir,"index.ts");
  const original="export const oldValue = 1;\n";
  await writeFile(src,original);
  await writeFile(join(dir,".env"),"DO_NOT_READ");
  await writeFile(join(dir,"data.txt"),"password=notARealPassword");
  await writeFile(join(dir,"notes.md"),"read this line\n".repeat(1120));
  await writeFile(join(dir,"spec.pdf"),pdf());
  await writeFile(join(dir,"requirements.docx"),zipSync({"word/document.xml":strToU8("<w:document><w:p><w:t>測試文件</w:t></w:p></w:document>")}));
  await writeFile(join(dir,"cases.xlsx"),zipSync({"xl/sharedStrings.xml":strToU8("<sst><si><t>案例</t></si></sst>"),
    "xl/worksheets/sheet1.xml":strToU8('<worksheet><row><c r="A1" t="s"><v>0</v></c></row></worksheet>')}));
  await mkdir(join(parent,"external"));
  await writeFile(join(parent,"external","outside.txt"),"private");
  await symlink(join(parent,"external"),join(dir,"shadow"),process.platform==="win32"?"junction":"dir");
  const scope={roots:[{path:dir,local:true,write:true}],depth:"full",keywords:"",exclude:[]};
  const {id:roomId}=await call({action:"room",name:"資料閱讀"});
  const load=()=>call({action:"load",roomId});
  const space=(command,extra={})=>({action:"workspace",roomId,command,...extra});
  const control=(m,command,text)=>({action:"meeting",roomId,id:m.id,revision:m.revision,command,text});
  async function until(test) {
    for(let i=0;i<200;i++){
      const state=await load();
      if(test(state))return state;
      await wait(90);
    }
    throw Error("Workspace timeout "+(await load()).meeting.note);
  }
  const preview=await call(space("preview",{scope}));
  assert.deepEqual(preview.errors,[]);
  assert.equal(preview.files.length,5);
  assert.ok(preview.segments.length>5);
  assert.ok(preview.omitted.length>=3);
  assert.ok(!JSON.stringify(preview).includes("outside.txt"));
  for(const path of [join(dir,".env"),join(dir,"shadow"),dir+"\\..\\external"]) {
    await call(space("preview",{scope:{...scope,roots:[{path,local:true,write:false}]}}),409);
  }
  const legacy = await call({action:"room",name:"舊訊息權限測試"});
  const oldMessage = await call({action:"send",roomId:legacy.id,body:"請回答本機問題。",targets:[roster.pm]});
  const legacyWorkspace = (command,options={}) =>
    call({action:"workspace",command,roomId:legacy.id,...options});
  await legacyWorkspace("bind",{scope,expected:preview.version});
  await call({action:"reply",roomId:legacy.id,messageId:oldMessage.id,agentId:roster.pm.id});
  await legacyWorkspace("detach",{version:preview.version});
  assert.equal((await call({action:"load",roomId:legacy.id})).workspace.restricted,true);

  await call(space("bind",{scope,expected:preview.version}));
  let version=preview.version;
  const find=name=>preview.files.findIndex(f=>f.name.endsWith(name));
  for(const [file,excerpt] of [["spec.pdf","Workspace verification"],["cases.xlsx","A1=案例"],["requirements.docx","測試文件"]]){
    assert.ok((await call(space("view",{index:find(file),version}))).text.includes(excerpt));
  }
  const participants=Object.values(roster);
  const settings={...defaults,manual:true,min:2,max:2,retries:1,calls:90};
  const start=topic=>({action:"openMeeting",roomId,participants,version,settings,topic});
  const cloud=(await load()).members.find(a=>a.provider==="claude");
  await call({...start("local-only"),participants:[roster.pm,{id:cloud.id,source:"Claude"}]},409);
  await call({...start("no-version"),version:undefined},409);
  await call({...start("automatic"),settings:{...settings,manual:false}});
  const automatic=(await until(b=>b.meeting.phase==="decision")).meeting;
  assert.ok(automatic.prep.readers.every(r=>r.report));
  assert.equal(automatic.calls,preview.batches.length*4+4+15);
  await call(control(automatic,"cancel"));
  await call(start("reader-failure"));
  const failed=(await until(b=>b.meeting.phase==="paused")).meeting;
  assert.equal(failed.stage,"prepare");
  assert.equal(failed.prep.readers[1].attempts,2);
  assert.equal(failed.prep.readers.filter(r=>r.report).length,3);
  await call(control(failed,"beginDiscussion"),409);
  await call(control(failed,"exclude",roster.pm.id),409);
  await call(control(failed,"exclude",roster.engineer.id));
  await call(control((await load()).meeting,"resume"));
  assert.equal((await until(b=>b.meeting.phase==="prepared")).meeting.participants.length,3);
  await call(control((await load()).meeting,"cancel"));
  await call(start("delayed-reader"));
  const reading=(await until(b=>b.meeting.calls>0)).meeting;
  await call(control(reading,"pause"));
  await wait(500);
  const paused=(await load()).meeting;
  assert.equal(paused.phase,"paused");
  assert.equal(paused.prep.readers.filter(r=>r.report).length,0);
  await call(control(paused,"cancel"));

  await call(start("project investigation"));
  const prepared=(await until(b=>b.meeting.phase==="prepared")).meeting;
  assert.ok(prepared.prep.readers.every(r=>r.report&&Object.keys(r.notes).length===preview.segments.length));
  assert.equal(prepared.round,0);
  assert.equal((await load()).tasks.length,0);
  const revised=original+"// updated\n";
  await writeFile(src,revised);
  await call(control(prepared,"beginDiscussion"));
  const stale=(await load()).meeting;
  assert.ok(stale.prep.changed);
  const update=await call(space("preview",{scope,version}));
  await call(space("bind",{scope,version,expected:update.version,revision:stale.revision}));
  version=update.version;
  const saved=(await load()).meeting;
  assert.ok(saved.prep.readers.every(r=>!r.report&&Object.keys(r.notes).length===preview.segments.length-1));
  await call(control(saved,"resume"));
  const again=(await until(b=>b.meeting.phase==="prepared")).meeting;
  await call(control(again,"beginDiscussion"));
  const m=(await until(b=>b.meeting.phase==="decision")).meeting;
  const decision={id:m.id,revision:m.revision,primary:0,notes:"",trigger:"",override:false};
  const goal=decisionGoal(m,decision);
  assert.ok(goal.includes(version));
  const suggest=space("suggest",{version,index:find("index.ts"),agent:roster.engineer.id,source:roster.engineer.source,instruction:"修改名稱"});
  await call(suggest,409);
  await call({action:"startFlow",roomId,key:randomUUID(),decision,goal,title:"改名",roster,needProof:true});
  await until(b=>b.flow?.phase==="verify");
  await call({...suggest,index:find("spec.pdf")},409);
  await call(suggest);
  const id=(await load()).workspace.changes[0].id;
  assert.equal(await readFile(src,"utf8"),revised);
  await writeFile(src,original);
  await call(space("apply",{version,id}),409);
  await writeFile(src,revised);
  await call(space("apply",{version,id}));
  assert.equal(await readFile(src,"utf8"),revised.replace("oldValue","newValue"));
  await call(space("apply",{version,id}),409);
  await call(space("restore",{version,id}));
  assert.equal(await readFile(src,"utf8"),revised);
  console.log("Workspace boundaries, PDF, Office, version changes, readiness, retries, pause, exclusion, diff, apply, revert passed.");
}
