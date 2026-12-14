import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {setTimeout as wait} from "node:timers/promises";
import {estimateBudget,decisionGoal,unanimous,defaults} from "../src/lib/meeting.ts";

export async function testMeeting(call,roster) {
  const open=async(topic,settings={})=>{
    const {id:roomId}=await call({action:"room",name:topic});
    await call({action:"openMeeting",roomId,topic,participants:Object.values(roster),settings:{...defaults,...settings}});
    return roomId;
  };
  const load=roomId=>call({action:"load",roomId});
  const act=(m,command,text)=>({action:"meeting",roomId:m.roomId,id:m.id,revision:m.revision,command,text});
  async function until(roomId,phase) {
    for(let i=0;i<250;i++) {
      const state=await load(roomId);
      if(state.meeting.phase===phase) return state;
      if(state.meeting.phase==="paused") throw Error(state.meeting.note);
      await wait(80);
    }
    throw Error("Meeting timeout "+phase);
  }
  assert.deepEqual(estimateBudget(defaults,10,3),{first:43,reading:40,readingLimit:50,calls:86});
  assert.equal(estimateBudget(defaults,12,500).readingLimit,5000);
  assert.equal(estimateBudget(defaults,4,3).calls,40);
  assert.equal(estimateBudget(defaults,10,3,2,false).first,8);
  assert.equal(estimateBudget(defaults,10,3,2,true).first,11);
  const roomId=await open("need-info");
  const question=await until(roomId,"question");
  assert.match(question.meeting.note,/規模/);
  async function ask(before,agent){
    const send={action:"send",roomId:before.roomId,meetingId:before.id,body:"@"+agent.name+" 請解釋",targets:[agent]};
    await call({...send,meetingId:randomUUID()},409);
    await call({...send,meetingId:undefined},409);
    const q=await call(send);
    const reply={action:"reply",roomId:before.roomId,messageId:q.id,agentId:agent.id};
    await call({...reply,agentId:roster.qa.id},409);
    const answer=await call(reply);
    assert.equal(answer.body,"會中提問 · "+agent.name+" 已回答");
    assert.equal((await call(reply)).id,answer.id);
    assert.deepEqual((await load(before.roomId)).meeting,before);
  }
  await ask(question.meeting,roster.pm);
  const direct={action:"startFlow",key:randomUUID(),title:"test",roster,roomId,goal:"bypass",needProof:false};
  await call(direct,409);
  await call({action:"archiveRoom",roomId,updatedAt:question.rooms.find(r=>r.id===roomId).updatedAt},409);
  await call(act(question.meeting,"supplement","補充說明"));
  const {meeting:m,tasks,flow,messages}=await until(roomId,"decision");
  await ask(m,roster.engineer);
  assert.equal(m.round,4);
  assert.equal(m.calls,29);
  assert.equal(tasks.length,0);
  assert.equal(flow,null);
  assert.ok(unanimous(m,0)&&unanimous(m,1));
  assert.equal(messages.filter(r=>r.body.startsWith("initial-answer")).length,4);
  assert.ok(!messages.some(r=>/MISSING|LEAK/.test(r.body)));
  const decision={id:m.id,revision:m.revision,primary:0,backup:1,trigger:"測試失敗",notes:"先做原型",override:false};
  const goal=decisionGoal(m,decision);
  assert.match(goal,/補充說明/);
  assert.match(goal,/先做原型/);
  const approve={...direct,goal,decision};
  await call({...approve,decision:{...decision,revision:m.revision-1}},409);
  await call({...approve,decision:{...decision,backup:0}},409);
  await call({...approve,goal:"changed"},409);
  const job=await call(approve);
  assert.equal(job.roomId,roomId);
  await call({...approve,key:randomUUID()},409);
  const state=await load(roomId);
  assert.equal(state.meeting.phase,"approved");
  assert.equal(state.tasks.length,1);
  assert.ok(state.messages.some(r=>r.body===goal));
  await call({action:"controlFlow",taskId:job.taskId,roomId,revision:state.flow.revision,command:"cancel"});

  const dissent=await open("no-consensus",{max:3});
  const disputed=(await until(dissent,"decision")).meeting;
  assert.ok(unanimous(disputed,0)&&!unanimous(disputed,1));
  const disputedVote={...decision,id:disputed.id,revision:disputed.revision};
  assert.equal(decisionGoal(disputed,disputedVote),undefined);
  await call({...direct,key:randomUUID(),roomId:dissent,decision:disputedVote},409);
  await call(act(disputed,"continue"));
  const again=(await until(dissent,"decision")).meeting;
  assert.equal(again.round,4);
  await call(act(again,"cancel"));

  const skip=await open("need-info-skip",{min:2,max:2});
  await call(act((await until(skip,"question")).meeting,"proceed"));
  const skipped=(await until(skip,"decision")).meeting;
  assert.equal(skipped.round,2);
  await call(act(skipped,"cancel"));
  const invalid=await open("invalid-ballot");
  const bad=(await until(invalid,"paused")).meeting;
  assert.equal(bad.ballots.length,0);
  assert.equal(bad.stage,"vote");
  await call(act(bad,"cancel"));
  const capped=await open("call-limit",{calls:5,autoBudget:false});
  const limit=(await until(capped,"decision")).meeting;
  await ask(limit,roster.reviewer);
  assert.equal(limit.settings.calls,5);
  assert.equal(limit.calls,28);
  assert.equal(limit.localCalls,limit.calls);
  assert.equal(limit.round,4);
  await call(act(limit,"continue"));
  const extra=(await until(capped,"decision")).meeting;
  assert.equal(extra.round,5);
  assert.equal(extra.localCalls,extra.calls);
  await call(act(extra,"cancel"));
  const other=await call({action:"member",name:"另一位 PM",roles:["pm"],model:"test-model",provider:"ollama",notes:"",status:"active"});
  const {id:two}=await call({action:"room",name:"多位專案經理"});
  await call({action:"openMeeting",roomId:two,topic:"PM 交叉審議",
    participants:[{id:other.id,source:roster.pm.source},roster.pm,roster.engineer],settings:{...defaults,min:2,max:2,host:other.id}});
  const dual=await until(two,"decision");
  assert.equal(dual.meeting.participants[0].id,other.id);
  assert.equal(dual.meeting.ballots.length,3);
  assert.equal(dual.messages.filter(r=>r.source?.includes("獨立提案") && r.role==="pm").length,2);
  assert.deepEqual(dual.messages.filter(r=>r.source?.includes("整理方案")).map(r=>r.agentId),[other.id]);
  await call(act(dual.meeting,"cancel"));
  const slow=await open("slow-run");
  await call(act((await load(slow)).meeting,"pause"));
  const paused=(await load(slow)).meeting;
  await call(act(paused,"resume"));
  await call(act(paused,"resume"),409);
  await call(act((await load(slow)).meeting,"cancel"));
  await wait(1000);
  const end=await load(slow);
  assert.equal(end.meeting.phase,"cancelled");
  assert.ok(!end.messages.some(msg=>msg.agentId));
  console.log("Multi-round meetings, privacy, clarification, votes, approvals, caps, pause and cancellation passed.");
}
