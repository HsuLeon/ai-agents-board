import {prisma} from "./prisma";
import {safePath} from "./scan";
import {z} from "zod";
const id=z.string().min(1).max(100);
export const projectInput=z.object({
  action:z.literal("project"),command:z.enum(["new","save","archive","restore","delete"]),
  id:id.optional(),revision:z.number().int().optional(),name:z.string().trim().min(1).max(80),
  copyFrom:id.optional(),confirmId:id.optional(),roots:z.array(z.string().trim().min(1).max(500)).max(12).default([]),
  investigate:z.boolean().default(false)
});
function findActiveProject(projectId?: string, roomId?: string) {
  return prisma.project.findFirst({
    where: { archived: false, id: projectId, ...(roomId ? { rooms: { some: { id: roomId } } } : {}) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }]
  });
}

export async function activeProject(projectId?: string, roomId?: string) {
  const project = await findActiveProject(projectId, roomId);
  if (!project) throw Error("請先選擇啟用中的專案");
  return project;
}

// Preserve single-project clients while avoiding global reads or writes.
export async function apiProject(request: Request) {
  const id = new URL(request.url).searchParams.get("projectId");
  return (await findActiveProject(id ?? undefined))?.id;
}

export async function projectAction(x:z.infer<typeof projectInput>){
 try{
 const settings=x.command==="save"||x.command==="new";
 const roots=settings?JSON.stringify([...new Set(await Promise.all(x.roots.map(safePath)))]):"[]";
 if(settings&&x.investigate&&roots==="[]")throw Error("請指定允許唯讀調查的專案來源。");
 return Response.json(await prisma.$transaction(async tx=>{
 if(x.command==="new"){
  const project=await tx.project.create({data:{name:x.name,roots,investigate:x.investigate}});
  const room=await tx.chatRoom.create({data:{projectId:project.id,name:"專案大廳"}});
  if(x.copyFrom){
   const profiles=await tx.agent.findMany({where:{projectId:x.copyFrom,project:{archived:false}},include:{roles:true,capabilities:true}});
   for(const a of profiles)await tx.agent.create({data:{projectId:project.id,name:a.name,provider:a.provider,model:a.model,status:a.status,maxConcurrentTasks:a.maxConcurrentTasks,
    roles:{create:a.roles.map(({role})=>({role}))},capabilities:{create:a.capabilities.filter(c=>c.capability.startsWith("board:")).map(({capability})=>({capability}))}}});
  }
  return {projectId:project.id,roomId:room.id};
 }
 const p=x.id&&await tx.project.findUnique({where:{id:x.id},include:{rooms:{include:{discussion:true,memories:{where:{slot:"coordination"}}}},tasks:{include:{artifacts:{where:{id:{startsWith:"auto:"}}}}}}});
 if(!p||p.revision!==x.revision)throw Error("專案已更新，請重新整理。");
 if(p.rooms.some(r=>[r.discussion,...r.memories].some(m=>m&&JSON.parse(m.content).phase==="running"))||p.tasks.some(t=>t.artifacts.some(a=>JSON.parse(a.content).phase==="running")))throw Error("請先暫停進行中的討論或派工。");
 const where={id:p.id,revision:p.revision};
 if(x.command==="delete"){
  if(!p.archived||p.name!==x.name||x.confirmId!==p.id)throw Error("請確認封存專案名稱。");
  await tx.project.delete({where});return {};
 }
 if(x.command==="archive"&&await tx.project.count({where:{archived:false}})<=1)throw Error("請至少保留一個啟用中的專案。");
 await tx.project.update({where,data:{revision:{increment:1},...(settings?{name:x.name,roots,investigate:x.investigate}:{archived:x.command==="archive"})}});
 return {projectId:x.command==="archive"?undefined:p.id};
 },{isolationLevel:"Serializable"}));
 }catch(e){return Response.json({error:e instanceof Error&&/[一-鿿]/.test(e.message)?e.message:"操作失敗，請確認路徑、專案狀態與版本。"},{status:409})}
}
