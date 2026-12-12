import {unzipSync} from "fflate";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { randomUUID } from "node:crypto";

export async function testDispatch(call,base) {
  const roster = {};
  for (const role of ["pm","engineer","reviewer","qa"]) {
    const name = role.toUpperCase();
    const {id} = await call({action:"member", name,roles:[role],provider:"ollama",model:"test-model",status:"active",notes:""});
    roster[role] = {id,name,source:"Ollama · test-model"};
  }
  const start = goal => ({action:"startFlow",key:randomUUID(),goal,roster,title:"test",needProof:true});
  const load = roomId => call({action:"load",roomId});
  const control = (flow,command,proof) => ({action:"controlFlow",taskId:flow.taskId,roomId:flow.roomId,revision:flow.revision,command,proof});
  async function until(roomId, phase) {
    for(let i=0;i<400;i++) {
      const state = await load(roomId);
      if (state.flow.phase===phase) return state;
      if (state.flow.phase==="failed") throw Error(state.flow.note+" "+state.messages.at(-1).body.slice(-420));
      await wait(120);
    }
    throw Error("Did not reach "+phase);
  }
  const stop = start("stop-check");
  const first = await call(stop);
  assert.equal((await call(stop)).roomId,first.roomId);
  const pending = await load(first.roomId);
  await call(control(pending.flow,"cancel"));
  await wait(1150);
  const stopped = await load(first.roomId);
  assert.equal(stopped.flow.phase,"cancelled");
  assert.equal(stopped.messages.length,1);
  assert.equal(stopped.tasks[0].currentOwnerAgentId,null);
  await call(control(stopped.flow,"retry"),409);
  const {roomId} = await call(start("fail-check"));
  const failed = await until(roomId,"failed");
  const retry = control(failed.flow,"retry");
  await call(retry);
  await call(retry,409);
  const paused = await until(roomId,"verify");
  assert.equal(paused.flow.changes,1);
  await call({action:"archiveRoom",roomId,updatedAt:paused.rooms.find(r=>r.id===roomId).updatedAt},409);
  assert.deepEqual(paused.messages.map(m=>m.author),["我","PM","ENGINEER","REVIEWER","ENGINEER","REVIEWER"]);
  await call(control(paused.flow,"verify","tested locally"));
  const hold = await until(roomId,"ready");
  assert.equal(hold.flow.unverified,true);
  assert.equal(hold.tasks[0].status,"qa");
  await call(control(hold.flow,"accept"),409);
  await call(control(hold.flow,"verify","reverified"));
  const ready = await until(roomId,"ready");
  assert.deepEqual(ready.messages.slice(-3).map(m=>m.author),["我","QA","PM"]);
  assert.equal(ready.tasks[0].status,"acceptance");
  await call(control(ready.flow,"accept"));
  const end = await load(roomId);
  assert.equal(end.tasks[0].status,"done");
  assert.equal(end.flow.phase,"done");
  const project=(recipe,builder)=>({...start("tools-check "+(recipe==="win32"?"win-check":"")),project:{recipe,builder},needProof:false});
  const update=(role,toolMode,tools=[])=>call({action:"member",...roster[role],roles:[role],provider:"ollama",model:"test-model",status:"active",notes:"",toolMode,tools});
  await update("reviewer","off");
  await call(project("typescript","reviewer"),409);
  await update("reviewer","custom",["read","build"]);
  await call(project("typescript","reviewer"),409);
  await update("reviewer","custom",["read","build","pack"]);
  await call(project("shell","reviewer"),400);
  const job=await call(project("typescript","reviewer"));
  const built=await until(job.roomId,"ready");
  assert.equal(built.flow.changes,2);
  assert.equal(built.flow.unverified,false);
  assert.match(built.flow.checks,/2\/2/);
  assert.ok(built.messages.some(m=>m.author==="REVIEWER" && m.source==="本機工具 · 建置" && m.body.includes("成功")));
  assert.ok(built.messages.some(m=>m.author==="QA" && m.source==="本機工具 · 測試"));
  const download=async state=>{
    assert.ok(state.download);
    const res=await fetch(base+state.download);
    assert.equal(res.status,200);
    return unzipSync(new Uint8Array(await res.arrayBuffer()));
  };
  const files=await download(built);
  assert.deepEqual(Object.keys(files).sort(),["README.md","main.js","main.ts","tests.json"]);
  assert.match(new TextDecoder().decode(files["main.ts"]),/input\+1/);
  await call(control(built.flow,"accept"));
  console.log("Permissions, real TS compiler, repair, isolated QA, independent reviewer build and ZIP passed.");
  if(process.argv.includes("--msvc")) {
    const c=await call(project("win32","engineer"));
    const win=await until(c.roomId,"ready");
    assert.ok(win.flow.unverified);
    assert.match(win.flow.checks,/PE/);
    await call(control(win.flow,"accept"),409);
    const zip=await download(win);
    assert.ok(zip["main.cpp"] && zip["app.exe"].length>1000);
    console.log("MSVC build, PE validation, QA hold and ZIP passed.",zip["app.exe"].length);
  }
  console.log("Cancellation, deduplication, retry, revision, verification, acceptance passed.");
}
