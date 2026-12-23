import type {Member} from "./chat";

export const stages={select:"選擇參與者與引用",plan:"比對意見",exchange:"針對分歧討論",revise:"修訂草案",confirm:"逐一確認",report:"主持人技術裁決"};
export const positions={agree:"同意",conditional:"有條件同意",oppose:"反對",unknown:"待查證"};
export type Position=keyof typeof positions;
export type Seat=Pick<Member,"id"|"name"|"provider"|"roles"> & {source:string};
export type Query={target:number;question:string};
export type Investigation={
  target:number;terms:string[];result?:{
    id?:string;pages?:number;scanned:number;skipped:number;limited:boolean;time:number;
    matches:{term:string;count:number;provided?:number;remaining?:number;lines:{file:string;line:number;text:string}[]}[];
  };
};
export type Turn={actor:number;round:number;stage:keyof typeof stages;text:string;
  evidence?:number[];question?:string;position?:Position;requests?:Query[]};
export const outcomes={accept:"採納",reject:"不採納",verify:"待驗證"};
export const boundaries={scope:"需求或目標變更",cost:"額外費用或採購",files:"修改專案檔案",sharing:"擴大雲端分享",risk:"重大且不可逆的風險"};
export type Ruling={turn:number;action:keyof typeof outcomes;reason:string};
export type ReadingRecord={
  total:number;files:number;catalog:string[];
  readers:{id:string;count:number;segments:number[];report:boolean}[];
};
export type CoordinationActivity = {
  id:string;
  revision:number;
  stage:"waiting"|"thinking"|"writing";
  started:number;
};
export type DraftItem={
  owner:number;
  deliverable:string;
  acceptance:string;
  prerequisite:string;
  approvedAt?:number;
};
export type Coordination={
  wantsTasks?:boolean;
  items?:DraftItem[];
  id:string;roomId:string;revision:number;anchor:number;sourceIds:number[];topic:string;
  members:Seat[];omitted:string[];candidates:number[];groupIds?:number[];restricted:boolean;version?:string;policyRevision:number;shared:boolean;meetingId?:string;
  phase:"running"|"paused"|"cancelled"|"done";stage:keyof typeof stages;
  round:number;queue:Query[];followUps?:Query[];draft:string;turns:Turn[];notes:string[];note:string;
  clarification?:{question:string;replyIds:number[]};
  liveSearch?:boolean;investigation?:Investigation;
  evidence?:number[];reading?:ReadingRecord; rulings?:Ruling[]; stopReason?:string;
  local:number;cloud:number;limit:number;checks:Turn[];updated:number;
};
export const maxRounds=5;
export const maxEvidence=36000;
export const requestLabel="主持人協調";
export function isCoordinationCommand(text:string) {
  return /^(?:@\S+\s+)?\/(?:協調|coordinate)(?:\s|$)/i.test(text.trim());
}
export function isActive(c?:Coordination|null){return c?.phase==="running"||c?.phase==="paused";}
export function speaker(c:Coordination){
  if(c.stage==="exchange")return c.queue[0].target;
  if(c.stage==="confirm")return c.checks.length+1;
  return 1;
}

// Report only the active workflow. Completion is per round and per phase:
// a participant who spoke during exchange may still owe a confirmation.
export function coordinationProgress(c: Coordination, id: string) {
  if (!isActive(c)) return "";
  const seat = c.members.findIndex(p => p.id === id) + 1;
  if (!seat) return "未參與本次協調";
  if (c.phase === "paused") {
    const actor = speaker(c);
    if (actor === seat) return stages[c.stage] + (/逾時/.test(c.note) ? " · 回覆逾時" : " · 已暫停");
    return "等待 " + c.members[actor-1].name + " 接續";
  }
  if (speaker(c) === seat) return "協調中";
  if (c.stage === "select") return "等待主持人選人";
  if (c.stage === "confirm") return seat <= c.checks.length ? "已完成發言" : "等待協調發言";
  if (c.stage === "report") return "已完成發言";
  if (c.queue.some(q => q.target === seat)) return "等待協調發言";
  return c.turns.some(t => t.round === c.round && t.actor === seat && t.stage !== "select")
    ? "已完成發言" : "等待協調發言";
}

export function unanimous(c:Coordination){
  return c.checks.length===c.members.length&&c.checks.every(t=>t.position==="agree");
}
export type QuestionTarget={
  id:string;source:string;version?:string;meetingId?:string;sharingRevision?:number;
  auto?:boolean;suggestion?:string; replaces?:number; investigationScope?:string;
};
export function suggestedHost(targets:string):QuestionTarget|undefined{
  const list:QuestionTarget[]=JSON.parse(targets);
  return list.length===1&&list[0].auto&&list[0].suggestion?list[0]:undefined;
}
