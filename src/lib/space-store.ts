import type {Prisma} from "@prisma/client";
import {prisma} from "./prisma";
import type {Space,ChangeSet} from "./space";
import type {Snapshot} from "./scan";

type DB=Prisma.TransactionClient;
let creating:Promise<unknown>|undefined;
export async function ensureSpaceTable() {
  creating??=prisma.$executeRaw`CREATE TABLE IF NOT EXISTS "ProjectWorkspace" (
    "roomId" TEXT NOT NULL PRIMARY KEY, "version" TEXT NOT NULL, "meta" TEXT NOT NULL, "texts" TEXT NOT NULL,
    "restricted" INTEGER NOT NULL DEFAULT 0, "changes" TEXT NOT NULL DEFAULT '[]',
    CONSTRAINT "ProjectWorkspace_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "ChatRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`.catch(e=>{creating=undefined;throw e;});
  await creating;
}
export type SpaceInfo={space:Space|null;restricted:boolean;changes:ChangeSet[]};
export async function info(roomId:string,db:DB=prisma):Promise<SpaceInfo> {
  const [row]=await db.$queryRaw<{meta:string;restricted:number;changes:string}[]>`SELECT meta,restricted,changes FROM "ProjectWorkspace" WHERE roomId=${roomId}`;
  return {space:row?JSON.parse(row.meta):null,restricted:!!row?.restricted,changes:row?JSON.parse(row.changes):[]};
}
export async function snapshot(roomId:string,version:string,db:DB=prisma):Promise<Snapshot|null> {
  const [row]=await db.$queryRaw<{meta:string;texts:string}[]>`SELECT meta,texts FROM "ProjectWorkspace" WHERE roomId=${roomId} AND version=${version}`;
  return row?.meta && row.meta!=="null"?{meta:JSON.parse(row.meta),texts:JSON.parse(row.texts)}:null;
}
export async function restrictRoom(roomId:string,db:DB) {
  await db.$executeRaw`UPDATE "ProjectWorkspace" SET restricted=1 WHERE roomId=${roomId}`;
}
export async function storeSpace(db:DB,roomId:string,next:Snapshot|null) {
  await db.$executeRaw`INSERT INTO "ProjectWorkspace" (roomId,version,meta,texts)
    VALUES (${roomId},${next?.meta.version??""},${JSON.stringify(next?.meta??null)},${JSON.stringify(next?.texts??[])})
    ON CONFLICT(roomId) DO UPDATE SET version=excluded.version,meta=excluded.meta,texts=excluded.texts`;
}
export async function storeChanges(db:DB,roomId:string,changes:ChangeSet[]) {
  await db.$executeRaw`UPDATE "ProjectWorkspace" SET changes=${JSON.stringify(changes)} WHERE roomId=${roomId}`;
}
