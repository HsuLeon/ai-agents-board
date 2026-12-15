import test from "node:test";
import assert from "node:assert/strict";
import {coordinationProgress} from "../src/lib/coordination.ts";
import {clarificationReplies,clarificationContext} from "../src/lib/clarification.ts";

const members=["host","second","third","fourth"].map(id=>({id,name:id}));
const c={members,phase:"running",stage:"exchange",round:2,queue:[{target:2},{target:3}],
  turns:[{round:1,actor:3},{round:2,actor:1},{round:2,actor:4}],checks:[]};
const labels=run=>members.map(m=>coordinationProgress(run,m.id));

test("show only the current coordination round and exclude uninvited members",()=>{
  assert.deepEqual(labels(c),["已完成發言","協調中","等待協調發言","已完成發言"]);
  assert.equal(coordinationProgress(c,"other"),"未參與本次協調");
  assert.deepEqual(labels({...c,phase:"paused"}),["等待 second 接續","針對分歧討論 · 已暫停","等待 second 接續","等待 second 接續"]);
  for(const phase of ["done","cancelled"])assert.deepEqual(labels({...c,phase}),["","","",""]);
});

test("selection, confirmation and reporting have independent status",()=>{
  assert.equal(labels({...c,stage:"select"})[1],"等待主持人選人");
  assert.deepEqual(labels({...c,stage:"confirm",checks:[{},{}]}),
    ["已完成發言","已完成發言","協調中","等待協調發言"]);
  assert.deepEqual(labels({...c,stage:"report"}),["協調中","已完成發言","已完成發言","已完成發言"]);
});

test("only original messages to the meeting host after the current question qualify",()=>{
  const meeting={id:"current",phase:"question",note:"幾人？",participants:members};
  const prompt={id:8,agentId:"host",replyTo:null,body:"摘要\n\n幾人？",source:"釐清需求 · Ollama"};
  const reply={id:9,author:"我",agentId:null,replyTo:null,source:"會中提問",body:"三人",
    targets:JSON.stringify([{id:"host",meetingId:"current"}])};
  const recent=[{...prompt,id:1},{...reply,id:2},prompt,reply,
    {...reply,id:10,targets:JSON.stringify([{id:"second",meetingId:"current"}])},
    {...reply,id:11,source:"主持人協調"},{...reply,id:12,targets:"invalid"},
    {...reply,id:13,targets:JSON.stringify([{id:"host",meetingId:"other"}])}];
  assert.deepEqual(clarificationReplies(meeting,recent),[{id:9,body:"三人"}]);
  assert.deepEqual(clarificationReplies({...meeting,phase:"decision"},recent),[]);
});

test("preserve the first answer and newest corrections without adding fenced attachments",()=>{
  const messages=Array.from({length:25},(_,i)=>({id:i,body:String(i)}));
  messages.push({id:25,body:"\x60\x60\x60\nprivate.txt\ncontent\n\x60\x60\x60"});
  assert.deepEqual(clarificationContext(messages).map(m=>m.id),[0,20,21,22,23,24]);
});
