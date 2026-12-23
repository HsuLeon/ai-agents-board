import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";

export async function testBoard(base,db) {
  const project=await db.project.create({data:{name:"Board concurrency trial"}});
  const foreign=await db.project.create({data:{name:"Other trial"}});
  const projectId=project.id;
  const spec=await (await fetch(base+"/api/openapi.json")).json();
  assert(spec.components.schemas.TransitionRequest.required.includes("revision"));
  assert(!spec.components.securitySchemes.agentIdHeader);
  const endpoint="/api/orchestrator/dispatch?projectId="+projectId;
  const request=(path,method="GET",body,token)=>fetch(base+path,{method,headers:{
    ...(token?{authorization:"Bearer "+token}:{origin:base}),
    ...(body?{"content-type":"application/json"}:{})
  },body:body?JSON.stringify(body):undefined});
  const post=(path,body,token)=>request(path,"POST",body,token);
  const status=async(p,expected)=>{
    const res=await p;
    assert.equal(res.status,expected,res.url+" "+(res.status!==expected?(await res.text()).slice(0,180):""));
    return res;
  };
  const agent=async(role,projectIdArg=projectId,state="active")=>{
    const token=randomUUID();
    const row=await db.agent.create({data:{projectId:projectIdArg,name:role,status:state,provider:"manual",
      roles:{create:{role}},apiTokenHash:createHash("sha256").update(token).digest("hex")}});
    return {...row,token};
  };
  const task=(data={})=>db.task.create({data:{title:"test",status:"development",currentOwnerRole:"engineer",projectId,...data}});
  const url=(t,suffix="")=>"/api/tasks/"+t.id+suffix;
  const read=t=>db.task.findUniqueOrThrow({where:{id:t.id},include:{leases:true,transitions:true,qaReports:true}});
  const [dev,qa,pm,other,disabled]=await Promise.all([agent("engineer"),agent("qa"),agent("pm"),agent("engineer",foreign.id),agent("engineer",projectId,"paused")]);
  const page=await (await fetch(base+"/tasks/new?project="+projectId)).text();
  const action=page.match(/name="(\$ACTION_ID_[^"]+)"/)?.[1];
  assert(action,"missing task server action");
  function submit(origin){
    const form=new FormData();
    form.set(action,"");
    for(const [key,value] of Object.entries({projectId,title:"manual",goal:"test",priority:"50",status:"planning"}))
      form.set(key,value);
    return fetch(base+"/tasks/new?project="+projectId,{method:"POST",body:form,headers:{origin},redirect:"manual"});
  }
  await status(submit("https://example.invalid"),403);
  assert.equal(await db.task.count({where:{projectId,title:"manual"}}),0);
  await status(submit(base),303);
  assert.equal(await db.task.count({where:{projectId,title:"manual"}}),1);
  const trigger=await db.$queryRaw`SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid='"Task"'::regclass AND tgname='board_assign' AND tgenabled='O'`;
  assert.equal(trigger[0].n,1);
  await assert.rejects(task({currentOwnerAgentId:other.id}));
  await status(fetch(base+endpoint,{method:"POST"}),403);
  await status(fetch(base+endpoint,{method:"POST",headers:{origin:"https://example.invalid"}}),403);
  await status(fetch(base+"/api/tasks",{method:"POST",headers:{origin:base},body:"{}"}),415);
  await status(fetch(base+"/api/agents/me",{headers:{"X-Agent-Id":dev.id}}),403);
  await status(request("/api/agents/me","GET",null,disabled.token),403);
  await status(request("/api/agents/me","GET",null,dev.token),200);
  await status(post(endpoint,null,dev.token),403);
  await status(post("/api/agents",{provider:"manual",name:"test",roles:["pm"],maxConcurrentTasks:-1}),400);
  const managed=await task({status:"qa",currentOwnerRole:"qa",artifacts:{create:{id:"auto:"+randomUUID(),type:"log",title:"run",content:"{}"}}});
  const before=await read(managed);
  await status(post(url(managed,"/transition"),{toStatus:"development",revision:0}),409);
  const report={summary:"complete",recommendation:"pass"};
  await status(post(url(managed,"/reports/qa"),report,qa.token),409);
  await status(post(url(managed,"/claim"),null,qa.token),409);
  assert.deepEqual(await read(managed),before);
  const a=await task(), b=await task();
  await status(request(url(a,"/context"),"GET",null,other.token),403);
  await status(post(url(a,"/claim"),null,other.token),403);
  await status(post(url(a,"/claim"),null,qa.token),403);
  await status(post(url(a,"/heartbeat"),{},dev.token),403);
  await Promise.all([status(post(endpoint),200),status(post(endpoint),200)]);
  const pair=await Promise.all([read(a),read(b)]);
  assert.deepEqual(pair.flatMap(t=>t.leases.map(l=>l.status)).sort(),["assigned","queued"]);
  const assigned=pair.find(t=>t.leases[0].status==="assigned");
  const queued=pair.find(t=>t.id!==assigned.id);
  await status(post(url(queued,"/heartbeat"),{},dev.token),403);
  await Promise.all([1,2].map(()=>status(post(url(assigned,"/claim"),null,dev.token),200)));
  assert.equal((await read(assigned)).leases.length,1);
  await status(post(url(assigned,"/progress"),{summary:"next",workerStatus:"progress_reported"},dev.token),201);
  await db.taskLease.updateMany({where:{taskId:assigned.id},data:{leaseUntil:new Date(0)}});
  await status(post(url(assigned,"/heartbeat"),{},dev.token),403);
  await status(post("/api/watchdog/scan?projectId="+projectId),200);
  assert.equal((await read(assigned)).status,"stalled");
  const message=await db.agentEvent.findFirstOrThrow({where:{taskId:assigned.id,type:"task_assigned"}});
  async function untilPublished(expected){
    for(let i=0;i<80;i++){
      const event=await db.agentEvent.findUniqueOrThrow({where:{id:message.id}});
      if(event.publishStatus===expected)return event;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error("Missing event state "+expected);
  }
  assert.equal((await untilPublished("failed")).attempts,1);
  await db.agentEvent.update({where:{id:message.id},data:{claimedAt:new Date(0)}});
  await Promise.all([status(post(endpoint),200),status(post(endpoint),200)]);
  assert.equal((await untilPublished("published")).attempts,2);
  assert.equal(await db.agentEvent.count({where:{taskId:assigned.id,type:"task_assigned"}}),1);
  assert.equal((await read(assigned)).leases.length,1);
  console.log("RabbitMQ simulated failure and competing retries preserved a single assignment");
  const ack="/api/agents/me/events/"+message.id+"/ack";
  await status(post(ack,null,other.token),404);
  await status(post(ack,null,dev.token),200);
  const v=await task({status:"planning",currentOwnerRole:"pm"});
  const changes=await Promise.all([1,2].map(()=>post(url(v,"/transition"),{toStatus:"discussion",revision:0})));
  assert.deepEqual(changes.map(x=>x.status).sort(),[200,409]);
  assert.equal((await read(v)).transitions.length,1);
  const q=await task({status:"qa",currentOwnerRole:"qa"});
  await status(post(url(q,"/reports/qa"),report,qa.token),403);
  await status(post(url(q,"/claim"),null,qa.token),200);
  const responses=await Promise.all([1,2].map(()=>post(url(q,"/reports/qa"),report,qa.token)));
  assert.deepEqual(responses.map(x=>x.status).sort(),[201,409]);
  const after=await read(q);
  assert.equal(after.qaReports.length,1);
  assert.equal(after.status,"acceptance");
  await status(post(url(q,"/claim"),null,pm.token),200);
  await status(post(url(q,"/reports/acceptance"),{summary:"checked",decision:"accepted"},pm.token),201);
  assert.equal((await read(q)).status,"done");
  // Force event persistence to fail only for the synthetic trial row.
  const fail=await task({status:"qa",currentOwnerRole:"qa"});
  await status(post(url(fail,"/claim"),null,qa.token),200);
  const snapshot=await read(fail);
  assert.match(fail.id,/^[0-9a-f-]{36}$/);
  await db.$executeRawUnsafe(`ALTER TABLE "AgentEvent" ADD CONSTRAINT trial_failure CHECK ("taskId" <> '${fail.id}')`);
  try {
    await status(post(url(fail,"/reports/qa"),report,qa.token),500);
    assert.deepEqual(await read(fail),snapshot);
  } finally {await db.$executeRawUnsafe('ALTER TABLE "AgentEvent" DROP CONSTRAINT trial_failure');}
  console.log("Board operator, role, lease, project, dispatch races, QA rollback and trigger checks passed");
}
