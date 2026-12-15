import type { Prisma } from "@prisma/client";
import type { Meeting } from "./meeting";
import { clarificationReplies } from "./clarification";

// Keep the meeting boundary independent of the general chat history window.
export async function priorReplies(db: Prisma.TransactionClient, m: Meeting, before?: number) {
  if (m.phase !== "question") return [];
  const where = {roomId: m.roomId, replyTo: null};
  const select = {id:true, agentId:true, author:true, body:true, source:true, targets:true, replyTo:true};
  const question = await db.chatMessage.findFirst({
    where: {...where, agentId:m.participants[0].id, source:{startsWith:"釐清需求 · "}, body:{endsWith:m.note}},
    orderBy:{id:"desc"}, select
  });
  if (!question) return [];
  const replies = await db.chatMessage.findMany({
    where: {...where, agentId:null, author:"我", source:"會中提問", id:{gt:question.id, lt:before}},
    orderBy:{id:"asc"}, select
  });
  return clarificationReplies(m, [question, ...replies]);
}
