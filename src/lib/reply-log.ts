import type {Prisma} from "@prisma/client";
import type {ReplyEvent} from "./chat";

type DB = Prisma.TransactionClient;

// Keep the timeline separate from message text and model context. PostgreSQL appends
// events in the same transaction that accepts the corresponding state change.
export async function logReply(db: DB, roomId: string, id: number, event: Omit<ReplyEvent,"at">) {
  const slot = "reply-log:"+id;
  const entry = {...event,at:Date.now()};
  const json = JSON.stringify(entry);
  await db.$executeRaw`INSERT INTO "RoomMemory"("roomId",slot,content)
    VALUES(${roomId},${slot},jsonb_build_array(${json}::jsonb)::text)
    ON CONFLICT("roomId",slot) DO UPDATE SET content=("RoomMemory".content::jsonb || jsonb_build_array(${json}::jsonb))::text`;
  return entry;
}

// A pending suggestion created before the timeline was introduced still has
// its original reason in targets. Carry that fact forward without inventing
// a decision timestamp or attributing the trigger to the user.
export async function preserveSuggestion(db:DB,roomId:string,id:number,suggestion?:string) {
  if(!suggestion)return;
  const slot="reply-log:"+id;
  const entry=JSON.stringify([{label:"舊版建議協調",detail:suggestion}]);
  await db.$executeRaw`INSERT INTO "RoomMemory"("roomId",slot,content) VALUES(${roomId},${slot},${entry}) ON CONFLICT DO NOTHING`;
}

export async function messagesWithLog(db: DB, roomId: string) {
  const messages = await db.chatMessage.findMany({where:{roomId},orderBy:{id:"asc"}});
  const rows = await db.$queryRaw<{slot:string;content:string}[]>`
    SELECT slot,content FROM "RoomMemory" WHERE "roomId"=${roomId} AND slot LIKE 'reply-log:%'`;
  const logs = new Map(rows.map(row => [Number(row.slot.slice("reply-log:".length)),JSON.parse(row.content) as ReplyEvent[]]));
  return messages.map(message => ({...message,replyLog:logs.get(message.id)}));
}
