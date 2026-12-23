import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { once } from "node:events";

import {PrismaClient} from "@prisma/client";
import {randomUUID} from "node:crypto";
if(!process.env.BOARD_TEST_DATABASE_URL)throw Error("Set BOARD_TEST_DATABASE_URL to an isolated *_trial database");
const url=new URL(process.env.BOARD_TEST_DATABASE_URL);
if(!url.pathname.endsWith("_trial"))throw Error("Use a separate *_trial database");
const schema="trial_"+randomUUID().replaceAll("-","");
url.searchParams.set("schema",schema);
mkdirSync(join(process.cwd(),'tmp'),{recursive:true});
const env={...process.env,DATABASE_URL:url.href,AAB_LOCAL_CHAT:"1",AAB_DELIVERIES:realpathSync.native(mkdtempSync(join(process.cwd(),"tmp","dispatch-")))};
execFileSync(process.execPath,["node_modules/prisma/build/index.js","migrate","deploy"],{env});
const client=new PrismaClient({datasourceUrl:url.href});
await client.project.create({data:{name:"test"}});
const dispatch = process.argv.includes("--dispatch");
if(dispatch)Object.assign(env,{AAB_CLAUDE_BIN:"aab-test-claude-stub",AAB_CODEX_BIN:"aab-test-codex-stub",
  RABBITMQ_MANAGEMENT_URL:"http://board-notify.invalid",RABBITMQ_USERNAME:"fixture",RABBITMQ_PASSWORD:"fixture"});
const port=process.argv.includes("--board-only")?"3330":"3329";
const app = spawn(process.execPath, [...(dispatch ? ["--require","./scripts/dispatch-fixture.cjs"] : []), "node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",port],
  {env, stdio: ["ignore","pipe","inherit"], windowsHide:true});
const base = "http://127.0.0.1:"+port;
async function call(data, expected=200, origin=base) {
  const res = await fetch(base+"/api/chat", {method:"POST", headers:{"content-type":"application/json","x-board-chat":"1", origin},body:JSON.stringify(data)});
  const body = await res.json();
  assert.equal(res.status, expected, body.error);
  return body;
}
try {
  await Promise.race([once(app, "exit").then(() => {throw Error("Cannot start test server");}),
    (async () => {
      for (let i=0;i<100;i++) {
        if ((await fetch(base).catch(()=>null))?.ok) return;
        await wait(150);
      }
      throw Error("Timeout");
    })()
  ]);
  if(!process.argv.includes("--board-only")){
    await runChat();
  }
  if(dispatch)await (await import("./check-board-api.mjs")).testBoard(base,client);
} finally {
  app.kill();
  await client.$executeRawUnsafe('DROP SCHEMA "'+schema+'" CASCADE');
  await client.$disconnect();
}

async function runChat(){
  assert.equal((await call({action:"load"})).rooms.length,0);
  await call({action:"load"},403,"https://example.org");
  const health = await call({action:"health"});
  console.log("Health", health);
  const {id:roomId} = await call({action:"room",name:"測試討論"});
  const {id:other} = await call({action:"room",name:"其他討論"});
  const model = health.models.find(n=>n==="gemma4:e4b") ?? health.models[0] ?? "local-test";
  const targets = [];
  for (const [name,role,provider,source] of [["Mia","pm","ollama","Ollama · "+model+" @ "+health.ollamaHost],["Kai","engineer","codex","ChatGPT"],["Luna","qa","ollama","Ollama · "+model+" @ "+health.ollamaHost],["Alex","reviewer","claude","Claude"]]) {
    const {id} = await call({action:"member", name, roles:[role],provider,model:provider==="ollama"?model:"",status:"active",notes:""});
    targets.push({id,source});
  }
  const payload = {action:"send",roomId,body:"這是連線測試，只回覆 OK 兩個字母。",targets};
  await call({...payload,targets:[{id:targets[0].id,source:"Claude"}]},409);
  const {id:messageId} = await call(payload);
  const reply = {action:"reply",roomId,messageId,agentId:targets[0].id};
  await call({...reply, roomId:other},409);
  await call({action:"task",roomId,title:"測試工作",goal:"測試說明",agentId:targets[1].id,role:"qa",criteria:""},400);
  if (process.argv.includes("--local") || process.argv.includes("--codex") || process.argv.includes("--claude")) {
    for (const {id,source} of targets) {
      if (!process.argv.includes(source==="ChatGPT" ? "--codex" : source==="Claude" ? "--claude" : "--local")) continue;
      const q = {...reply,agentId:id};
      const answer = await call(q);
      assert.ok(answer.body.trim());
      assert.ok(answer.source.startsWith(source));
      assert.equal(answer.agentId, id);
      console.log(source,answer.author,answer.body.slice(0,80));
      assert.equal((await call(q)).id,answer.id);
    }
  }
  if(dispatch){
    const testRoom=(await call({action:"room",name:"串流測試"})).id;
    const q=await call({...payload,roomId:testRoom,targets:[targets[0]],body:"STREAM-CHECK"});
    const input={...reply,roomId:testRoom,messageId:q.id};
    const stream=()=>fetch(base+"/api/chat",{method:"POST",headers:{"content-type":"application/json","x-board-chat":"1",origin:base,accept:"application/x-ndjson"},body:JSON.stringify(input)});
    const {jsonLines,readAnswer}=await import("../src/lib/reply-stream.ts");
    const first=await stream();
    assert.match(first.headers.get("content-type"),/ndjson/);
    const events=jsonLines(first.body);
    assert.equal((await events.next()).value.stage,"waiting");
    assert.deepEqual((await events.next()).value,{stage:"thinking"});
    assert.equal((await events.next()).value.delta,"串流");
    await call(input,409);
    await events.return();
    for(let i=0;i<80;i++){
      const report=await call({action:"modelReport",roomId:testRoom});
      if(!report.running.length&&report.usage.some(r=>r.result==="已取消"))break;
      await wait(50);
    }
    assert.equal((await call({action:"modelReport",roomId:testRoom})).usage[0]?.result,"已取消");
    assert.equal((await call({action:"load",roomId:testRoom})).messages.length,1);
    const parts=[];
    const result=await readAnswer(await stream(),event=>parts.push(event));
    assert.equal(result.body,"串流完成");
    assert.equal(parts.map(e=>e.delta).join(""),result.body);
    assert.ok(!JSON.stringify(parts).includes("不公開"));
    assert.equal((await call(input)).id,result.id);
    await (await import("./test-ollama-hosts.mjs")).testHosts(call,testRoom,targets,health.ollamaHost);
    const testState=await call({action:"load",roomId:testRoom});
    assert.equal(testState.messages.length,6);
    const updatedAt=testState.rooms.find(r=>r.id===testRoom).updatedAt;
    await call({action:"archiveRoom",roomId:testRoom,updatedAt});
    const archived=(await call({action:"load",roomId:testRoom})).archives.find(r=>r.id===testRoom);
    await call({action:"deleteArchive",roomId:testRoom,confirmId:testRoom,updatedAt:archived.updatedAt});
    console.log("Stream, cancellation, privacy, duplicate protection and retry passed");
  }
  const task = await call({action:"task",roomId,title:"測試工作",goal:"測試說明",agentId:targets[1].id,role:"engineer",criteria:"可建立任務"});
  const state = await call({action:"load",roomId});
  assert.equal(state.tasks[0].id,task.id);
  assert.equal(state.tasks[0].currentOwnerAgentId,targets[1].id);
  assert.equal((await call({action:"load",roomId:other})).messages.length,0);
  assert.equal((await call({action:"load",roomId:other})).tasks.length,0);
  const routes=["/", "/collaboration", "/archives","/dashboard","/board","/tasks/"+task.id,"/tasks/"+task.id+"/edit",
    "/tasks/new","/agents","/agents/new","/agents/"+targets[0].id+"/edit","/blocked","/questions",
    "/reports","/reports?type=qa","/reports?type=acceptance","/events","/orchestrator","/worker","/watchdog","/api-docs"];
  for (const route of routes) {
    const res=await fetch(base+route);
    assert.equal(res.status,200,route);
    const html=(await res.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"");
    assert.equal(html.match(/<aside class="rail"/g)?.length,1,route);
    assert.doesNotMatch(html,/class="(?:topbar|app-shell)"/,route);
    for(const href of ["/dashboard","/reports","/questions","/api-docs","/archives"]) assert.ok(html.includes('href="'+href+'"'),route+" "+href);
    if(route==="/tasks/"+task.id) assert.ok(html.includes('href="/?room='+roomId+'"'));
    if(route==="/worker") assert.match(html,/aria-expanded="true" aria-controls="more-tools"/);
  }
  console.log("Shared workspace, deep links and report filters passed");
  if(dispatch){
    await (await import("./check-project.mjs")).checkProject(call,base,state);
    await (await import("./check-inquiry.mjs")).checkInquiry(call);
  }
  const find = (rooms,id)=>rooms.find(room=>room.id===id);
  const manage = (action,room,expected=200,confirmId=room.id) =>
    call({action,roomId:room.id,updatedAt:room.updatedAt,confirmId},expected);
  const original = find(state.rooms,roomId);
  const rename = (room,name,expected=200)=>call({action:"renameRoom",roomId:room.id,updatedAt:room.updatedAt,name},expected);
  await rename(original,"  ",400);
  await rename(original,"已封存 · 禁止直接封存",400);
  await rename(original,"  新討論名稱  ");
  await rename(original,"舊版不可覆寫",409);
  await manage("archiveRoom",original,409);
  const renamed = await call({action:"load",roomId:other});
  assert.equal(renamed.roomId,other);
  assert.equal(find(renamed.rooms,other).name,"其他討論");
  const main = find(renamed.rooms,roomId);
  assert.equal(main.name,"新討論名稱");
  await manage("deleteArchive",main,409);
  const receipt = await manage("archiveRoom",main);
  const first = await call({action:"load"});
  assert.equal(first.roomId,other);
  assert.equal(first.rooms.length,1);
  const archived = find(first.archives,roomId);
  assert.equal(archived.name,"新討論名稱");
  assert.equal(receipt.updatedAt,archived.updatedAt);
  await rename(archived,"不可直接還原",409);
  assert.equal(archived._count.messages,state.messages.length);
  assert.equal(archived._count.tasks,1);
  assert.deepEqual((await call({action:"load",roomId})).messages,state.messages);
  await call(payload,409);
  await manage("deleteArchive",archived,400,other);
  await manage("restoreRoom",archived);
  await manage("deleteArchive",archived,409);
  const restored = await call({action:"load",roomId});
  assert.deepEqual(restored.messages,state.messages);
  await manage("archiveRoom",find(restored.rooms,roomId));
  await manage("archiveRoom",find(restored.rooms,other));
  const allArchived = await call({action:"load"});
  assert.equal(allArchived.roomId,"");
  assert.equal(allArchived.archives.length,2);
  await manage("deleteArchive",find(allArchived.archives,roomId));
  const afterDelete = await call({action:"load",indexOnly:true});
  assert.deepEqual(afterDelete.archives.map(room=>room.id),[other]);
  assert.equal((await fetch(base+"/tasks/"+task.id)).status,200);
  await manage("restoreRoom",afterDelete.archives[0]);
  assert.equal((await call({action:"load"})).roomId,other);
  console.log("Archive isolation, restore, confirmation and task retention passed");
  if (dispatch) await (await import("./test-dispatch.mjs")).testDispatch(call,base);
  console.log("Chat smoke test passed");
}
