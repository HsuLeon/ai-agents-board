import {strict as assert} from 'node:assert'
export async function checkProject(request,origin,original) {
  const call=(action,fields={},status=200)=>request({action,...fields},status)
  const fresh=await call('project',{name:"驗收-"+Date.now(),command:'new',copyFrom:original.project.id})
  const {roomId,projectId}=fresh
  const board=await call('load',{roomId})
  assert.equal(board.project.id,projectId)
  assert.equal(board.members.length,original.members.length);assert(!board.members.some(a=>original.members.some(x=>x.id===a.id)))
  assert.equal(board.messages.length,0);assert.equal(board.workspace.space,null)
  await call('project',{name:'驗收改名',id:projectId,revision:0,command:'save'})
  const a=board.members.find(member=>member.provider==="ollama")
  const source='Ollama · '+a.model+' @ '+a.ollamaHost
  const created=await call('send',{roomId,body:'test',targets:[{id:a.id,source}]})
  assert(created.id>Math.max(...original.messages.map(message=>message.id)))
  await call('send',{roomId,body:'test',targets:[{id:original.members[0].id,source}]},409)
  const same=await call('load',{roomId})
  assert.equal(same.project.name,'驗收改名')
  assert.equal(same.messages[0].replyLog.length,1)
  assert.equal(same.members[0].id,a.id)
  await call("task",{roomId,title:"fixture",goal:"test",agentId:a.id,role:a.roles[0],criteria:""})
  assert.equal((await call('load',{roomId})).tasks.length,1)
  assert.equal((await call('load',{roomId:original.roomId})).messages.length,original.messages.length)
  for(const endpoint of ["agents","tasks","agent-events","orchestrator/dispatch","watchdog/scan"]){
   const method=endpoint.includes("/")?"POST":"GET"
   const url=origin+"/api/"+endpoint
   assert.equal((await fetch(url+"?projectId=missing",{method,headers:{origin}})).status,404)
   if(endpoint==="agents"||endpoint==="tasks"){
    for(const [suffix,expected] of [["",original.project.id],["?projectId="+projectId,projectId]]){
     const data=await (await fetch(url+suffix)).json()
     assert(data[endpoint].length>0)
     assert(data[endpoint].every(item=>item.projectId===expected))
    }
   }
  }
  for(const id of [projectId,original.project.id]){
   const response=await fetch(origin+"/board?project="+id)
   assert.equal(response.status,200)
   assert.equal((await response.text()).includes("fixture"),id===projectId)
  }
  console.log('member isolation, rename, sequence, history and tasks passed')
  for(const [i,command] of ["archive","restore","archive","delete"].entries())await call('project',{command,id:projectId,name:'驗收改名',revision:i+1,confirmId:projectId})
  console.log("archive restore delete passed")
}
