import {prisma} from "./prisma";
import type {Prisma} from "@prisma/client";
import type {Coordination,CoordinationActivity} from "./coordination";
import {isActive} from "./coordination";

type DB=Prisma.TransactionClient;
const listeners=new Map<string,Set<()=>void>>();

// Transient per-request state. A token must never advance the persisted revision.
const activities = new Map<string,CoordinationActivity>();
export function reportActivity(c:Coordination,stage:CoordinationActivity["stage"]) {
  const previous=activities.get(c.id);
  if(previous && previous.revision>c.revision)return;
  const started=previous?.revision===c.revision ? previous.started : Date.now();
  activities.set(c.id,{id:c.id,revision:c.revision,stage,started});
  for(const notify of listeners.get(c.roomId)??[])notify();
}
export function clearActivity(c:Coordination) {
  if(activities.get(c.id)?.revision===c.revision)activities.delete(c.id);
}

// Register before reading so a commit during registration cannot be missed.
export async function watch(roomId:string,id:string,revision:number,signal:AbortSignal,seen?:CoordinationActivity["stage"]|"initial"){
  const subscribers=listeners.get(roomId)??new Set<()=>void>();
  listeners.set(roomId,subscribers);
  let resolve!:()=>void;
  const promise=new Promise<void>(done=>{resolve=done;});
  subscribers.add(resolve);
  const timer=setTimeout(resolve,25000);
  signal.addEventListener("abort",resolve,{once:true});
  try{
    const c=await latest(roomId);
    if(c?.id!==id||c.revision!==revision||!isActive(c))return Response.json({changed:true});
    const current=activities.get(id);
    if(seen!==undefined && current?.revision===revision && current.stage!==seen)
      return Response.json({changed:false,activity:current});
    if(!signal.aborted)await promise;
    const next=await latest(roomId);
    const changed=next?.id!==id||next.revision!==revision;
    const activity=activities.get(id);
    return Response.json({changed,activity:!changed&&activity?.revision===revision?activity:undefined});
  }finally{
    clearTimeout(timer);
    signal.removeEventListener("abort",resolve);
    subscribers.delete(resolve);
    if(!subscribers.size)listeners.delete(roomId);
  }
}
// Keep an immutable history when the next request replaces the current one.
export async function latest(roomId:string,db:DB=prisma):Promise<Coordination|null>{
  const [row]=await db.$queryRaw<{content:string}[]>`SELECT content FROM "RoomMemory" WHERE "roomId"=${roomId} AND slot='coordination'`;
  return row?JSON.parse(row.content):null;
}
// Member settings apply project-wide, including edits made outside the active room.
export async function memberCoordinations(db:DB,projectId:string,agentId:string){
  const rows=await db.roomMemory.findMany({
    where:{slot:"coordination",room:{projectId}},select:{content:true}
  });
  return rows.map(row=>JSON.parse(row.content) as Coordination)
    .filter(c=>isActive(c)&&c.members.some(p=>p.id===agentId));
}
export async function history(roomId:string){
  const rows=await prisma.$queryRaw<{content:string}[]>`SELECT content FROM "RoomMemory" WHERE "roomId"=${roomId} AND slot LIKE 'coordination:%' ORDER BY ordinal DESC`;
  return rows.map(r=>JSON.parse(r.content) as Coordination);
}
export async function create(db:DB,c:Coordination){
  const old=await latest(c.roomId,db);
  if(isActive(old))throw Error("此串已有協調進行中，請先完成或停止。");
  if(old)await db.$executeRaw`INSERT INTO "RoomMemory"("roomId",slot,content) VALUES(${c.roomId},${"coordination:"+old.id},${JSON.stringify(old)})`;
  await db.$executeRaw`INSERT INTO "RoomMemory"("roomId",slot,content) VALUES(${c.roomId},'coordination',${JSON.stringify(c)})
    ON CONFLICT("roomId",slot) DO UPDATE SET content=excluded.content`;
}
export async function advance(prev:Coordination,next:Coordination,final?:string){
  next.revision=prev.revision+1;
  next.updated=Date.now();
  const saved=await prisma.$transaction(async tx=>{
    const changed=await tx.$executeRaw`UPDATE "RoomMemory" SET content=${JSON.stringify(next)}
      WHERE "roomId"=${prev.roomId} AND slot='coordination' AND content=${JSON.stringify(prev)}`;
    if(!changed)return null;
    if(final){
      const host=next.members[0];
      await tx.chatMessage.create({data:{roomId:next.roomId,agentId:host.id,author:host.name,role:host.roles[0],
        body:final,source:"協調報告 · "+host.source,replyTo:next.anchor}});
      await tx.chatRoom.update({where:{id:next.roomId},data:{updatedAt:new Date()}});
    }
    return next;
  });
  if(saved)for(const notify of listeners.get(next.roomId)??[])notify();
  return saved;
}
