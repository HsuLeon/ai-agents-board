export {alive,monitor,running,timeout} from "./model-clock";
import {prisma} from "./prisma";

export type ModelLog={
  agent:string;memberId:string;model?:string;purpose:string;at:number;ms:number;result:string;
  input?:number;output?:number;estimated:number;context?:number;reserve:number;cuts:string[];masked:number;retry:boolean;
};
export async function recordModel(roomId:string,row:ModelLog){
  // Bounded per-room history. No raw prompt, reasoning or answer.
  try{
    await prisma.$transaction(async tx=>{
      await tx.roomMemory.create({data:{roomId,slot:"usage:"+crypto.randomUUID(),content:JSON.stringify(row)}});
      const old=await tx.roomMemory.findMany({where:{roomId,slot:{startsWith:"usage:"}},orderBy:{ordinal:"desc"},skip:60,select:{uid:true}});
      if(old.length)await tx.roomMemory.deleteMany({where:{roomId,uid:{in:old.map(o=>o.uid)}}});
    });
  }catch{console.warn("model metrics unavailable");}
}
export async function usage(roomId:string,take=60):Promise<ModelLog[]>{
  const rows=await prisma.roomMemory.findMany({where:{roomId,slot:{startsWith:"usage:"}},orderBy:{ordinal:"desc"},take,select:{content:true}});
  return rows.map(r=>JSON.parse(r.content));
}
