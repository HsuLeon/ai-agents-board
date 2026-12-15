// Offline, one-shot importer for a fresh PostgreSQL database. Node 24.
import {DatabaseSync} from "node:sqlite";
import {PrismaClient,Prisma} from "@prisma/client";
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
const db=new PrismaClient(),old=new DatabaseSync(process.argv[2]||"prisma/chat.db",{readOnly:true});
const projectId=randomUUID(), name=process.argv[3]||"匯入的專案";
old.exec("BEGIN");
if(old.prepare("pragma integrity_check").get().integrity_check!=="ok"||old.prepare("pragma foreign_key_check").all().length)throw Error("Broken source");
const models=Prisma.dmmf.datamodel.models.filter(m=>old.prepare("select 1 from sqlite_master where type='table' and name=?").get(m.name));
models.sort((a,b)=>Number(b.name==="ChatRoom")-Number(a.name==="ChatRoom"));
const workspace=old.prepare("select meta from ProjectWorkspace").all();
const roots=workspace.length===1?JSON.parse(workspace[0].meta)?.scope?.roots??[]:[];
const scoped=["Agent","Task","ChatRoom"];
try {
await db.$transaction(async tx=>{
 if(await tx.project.count())throw Error("Target already in use");
 await tx.project.create({data:{id:projectId,name,roots:JSON.stringify(roots.map(r=>r.path))}});
 for (const model of models){
  const rows=old.prepare('select * from "' + model.name + '" order by rowid').all();
  if(!rows.length)continue;
  const table=tx[model.name[0].toLowerCase()+model.name.slice(1)];
  for(const row of rows){
   for(const field of model.fields) if(row[field.name]!=null){
    if(field.type==="DateTime")row[field.name]=new Date(row[field.name]);
    if(field.type==="Boolean")row[field.name]=Boolean(row[field.name]);
   }
   if(scoped.includes(model.name))row.projectId=projectId;
   const saved=await table.create({data:row});
   for(const [k,v] of Object.entries(row))if(!isDeepStrictEqual(saved[k],v))throw Error(model.name+" mismatch "+k);
  }
  if(await table.count()!==rows.length)throw Error("Count mismatch "+model.name);
  console.log("verified",model.name,rows.length);
 }
 await tx.$queryRawUnsafe('SELECT setval(pg_get_serial_sequence(\'"ChatMessage"\',\'id\'), COALESCE(MAX(id),1), COUNT(*)>0) FROM "ChatMessage"');
},{timeout:120000});
console.log("Imported project",projectId);
}finally{old.close();await db.$disconnect()}
