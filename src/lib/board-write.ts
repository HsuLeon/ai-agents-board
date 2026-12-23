import {ZodError} from "zod";
import type {Prisma} from "@prisma/client";
import {after} from "next/server";
import {prisma} from "./prisma";
import {publishRabbitMqWakeSignal,routingKeyForAgentEvent} from "./rabbitmq";

export type Tx = Prisma.TransactionClient;
export class BoardError extends Error {
  readonly status:number;
  constructor(message:string,status=409){ super(message); this.status=status; }
}
export function boardFailure(e:unknown){
  if(e instanceof BoardError)return Response.json({error:e.message},{status:e.status});
  if(e instanceof ZodError)return Response.json({error:"請檢查輸入內容。"}, {status:400});
  const code=(e as {code?:string})?.code;
  if(code==="P2025"||code==="P2034"||code==="P2002")
    return Response.json({error:"資料已被更新，請重新確認。"},{status:409});
  return Response.json({error:"操作未完成，未提交變更。"},{status:500});
}

export const managed = {OR:["auto:", "past:", "release:"].map(startsWith=>({id:{startsWith}}))};
export function managedTask(task:{id:string;artifacts:{id:string}[]}) {
  return task.id.startsWith("job-") || task.artifacts.some(a=>/^(auto|past|release):/.test(a.id));
}

// Serialize short capacity decisions for the same project, never inference or network I/O.
export async function lockProject(tx:Tx,id:string) {
  const found=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "Project" WHERE id=${id} AND NOT archived FOR UPDATE`;
  if(!found.length) throw new BoardError("專案已停用。",403);
}
export async function lockTask(tx:Tx,id:string,source:"board"|"chat",revision?:number) {
  const row=await tx.task.findUnique({where:{id},select:{projectId:true}});
  if(!row) throw new BoardError("找不到任務。",404);
  await lockProject(tx,row.projectId);
  const task=await tx.task.findUnique({where:{id},include:{artifacts:{select:{id:true}},leases:true}});
  if(!task || task.projectId!==row.projectId || revision!==undefined && revision!==task.revision)
    throw new BoardError("任務已更新，請重新整理。");
  if(source==="board" ? managedTask(task) :
    !task.roomId || !task.artifacts.some(a=>a.id==="auto:"+task.roomId))
    throw new BoardError("此任務由聊天室管理，請回到原討論串。");
  return task;
}

export async function writeState(tx:Tx,task:{id:string;revision:number;status:string},data:Prisma.TaskUncheckedUpdateInput){
  return tx.task.update({where:{id:task.id,status:task.status,revision:task.revision},
    data:{...data,revision:{increment:1}}});
}

export async function boardWrite<T>(work:(tx:Tx)=>Promise<T>){
  const value=await prisma.$transaction(work,{maxWait:10000,timeout:20000});
  // Recovery also runs on a subsequent board command after an interrupted process.
  after(async()=>{await flushEvents().catch(()=>console.warn("Board event delivery deferred"));});
  return value;
}

export async function flushEvents(){
  const eligible={acknowledgedAt:null,publishStatus:{in:["pending","failed"]},attempts:{lt:3},
    OR:[{claimedAt:null},{claimedAt:{lt:new Date(Date.now()-60000)}}]};
  const rows=await prisma.agentEvent.findMany({where:eligible,orderBy:{createdAt:"asc"},take:50});
  for(const event of rows){
    const claimedAt=new Date();
    const lock=await prisma.agentEvent.updateMany({where:{...eligible,id:event.id,attempts:event.attempts},
      data:{claimedAt,attempts:{increment:1}}});
    if(!lock.count) continue;
    const routingKey=routingKeyForAgentEvent({targetAgentId:event.targetAgentId??undefined,targetRole:event.targetRole??undefined});
    let publishStatus="skipped",publishMessage="未設定通知對象";
    if(routingKey){
      try{
        const result=await publishRabbitMqWakeSignal({routingKey,payload:{
          eventId:event.id,type:event.type,agentId:event.targetAgentId,role:event.targetRole,
          taskId:event.taskId,questionId:event.questionId,createdAt:event.createdAt.toISOString()
        }});
        publishStatus=result.status;
        publishMessage=result.message;
      }catch{
        publishStatus="failed";
        publishMessage="通知失敗，可由工作收件匣讀取。";
      }
    }
    await prisma.agentEvent.updateMany({where:{id:event.id,claimedAt},data:{
      publishMessage,publishStatus,publishedAt:publishStatus==="published"?new Date():null
    }});
  }
}
