import assert from "node:assert/strict";

export async function testHosts(call,roomId,targets,local){
  const remote="192.168.10.24";
  const test=(host,status)=>call({action:"testOllama",host},status);
  for(const invalid of ["8.8.8.8","169.254.169.254","localhost","10.1.1.1:8080","192.168.0.999",""])await test(invalid,400);
  await test("10.0.0.9",400);
  assert.deepEqual((await test(remote)).models,["test-model","second-only"]);
  const [first,,second]=targets;
  const update=(ollamaHost,model="test-model",status=200)=>call({action:"member",id:first.id,name:"Mia",roles:["pm"],provider:"ollama",model,status:"active",notes:"",toolMode:"role",ollamaHost},status);
  const load=()=>call({action:"load",roomId});
  const send=(targets,status)=>call({action:"send",roomId,body:"HOST-CHECK",targets},status);
  const old=await send([first]);
  await update(remote);
  await update(local,"second-only",400);
  await update("8.8.8.8","test-model",400);
  const state=await load();
  assert.equal(state.members.find(a=>a.id===first.id).ollamaHost,remote);
  assert.equal(state.members.find(a=>a.id===second.id).ollamaHost,local);
  assert.equal((await call({action:"health"})).hosts.length,2);
  await send([first],409);
  const reply=(messageId,agentId,status)=>call({action:"reply",roomId,messageId,agentId},status);
  await reply(old.id,first.id,409);
  const q=await send([{id:first.id,source:"Ollama · test-model @ "+remote},second]);
  assert.equal((await reply(q.id,first.id)).body,remote);
  assert.equal((await reply(q.id,second.id)).body,local);
  await update(local);
  console.log("Per-member Ollama IP, host isolation, model validation, stale targets and actual routing passed");
}
