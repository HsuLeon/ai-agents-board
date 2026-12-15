import type { Message } from "./chat";
import type { Meeting } from "./meeting";

type Line = Pick<Message, "id" | "author" | "agentId" | "source" | "replyTo" | "targets" | "body">;
export type PriorAnswer = Pick<Line, "id" | "body">;

// Legacy conversations have no question key. Anchor on the latest formal
// clarification, then require the saved meeting and recipient IDs as well.
export function clarificationReplies(m: Meeting, messages: Line[]): PriorAnswer[] {
  if (m.phase !== "question" || !m.note) return [];
  const host = m.participants[0].id;
  const question = [...messages].reverse().find(row => row.agentId === host && row.replyTo === null &&
    row.source?.startsWith("釐清需求 · ") && row.body.endsWith(m.note));
  if (!question) return [];
  return messages.filter(row => {
    if (row.id <= question.id || row.agentId !== null || row.replyTo !== null ||
        row.author !== "我" || row.source !== "會中提問") return false;
    try {
      const targets = JSON.parse(row.targets);
      return Array.isArray(targets) && targets.some(t => t?.meetingId === m.id && t.id === host);
    } catch { return false; }
  }).map(({id, body}) => ({id, body}));
}

// Give the model the original wording, not a guessed decision. Reserve space
// for the first reply and recent corrections even after a long conversation.
export function clarificationContext(replies: PriorAnswer[]) {
  let remaining = 8000;
  const selected: PriorAnswer[] = [];
  for (const reply of [replies[0], ...replies.slice(1).reverse()]) {
    if (!reply || reply.body.length > remaining || reply.body.includes("```")) continue;
    selected.push(reply);
    remaining -= reply.body.length;
    if (selected.length === 6) break;
  }
  return selected.sort((a,b) => a.id - b.id);
}

export const clarificationRule = "先逐項比對主持人原問題與使用者後續原文。只採用明確回答，較新的明確更正優先。疑問、引文與假設不能當成決定，技術推測列待查證。已回答的項目不要再問，只列出尚缺且確實需要使用者決定的事項。會中問答不等於變更正式需求或授權執行。";
