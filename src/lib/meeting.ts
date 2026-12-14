import { z } from "zod";
import type { AgentRole } from "./types";

export const modes = {chat:"一般對話", team:"團隊討論", develop:"開發執行"};
export const stages = {prepare:"會前準備",clarify:"釐清需求", propose:"獨立提案", critique:"交叉評論", revise:"回應與修正", options:"整理方案", vote:"獨立表決", summary:"彙整決策"};
export const votes = {yes:"同意", conditional:"有條件同意", no:"反對"};
export const settingsSchema = z.object({
  mode:z.enum(["chat","team","develop"]), host:z.string().max(100),
  min:z.number().int().min(2).max(5), max:z.number().int().min(2).max(8),
  target:z.number().int().min(2).max(3), calls:z.number().int().min(5).max(5000),
  autoBudget:z.boolean().default(false),
  readingLimit:z.number().int().min(1).max(5000).default(40),
  manual:z.boolean().default(false),retries:z.number().int().min(0).max(3).default(3),
  idle:z.number().int().min(1).max(60).default(10),
  repairs:z.number().int().min(0).max(5)
}).refine(s=>s.min<=s.max);
export type Settings = z.infer<typeof settingsSchema>;
export const defaults:Settings = {mode:"chat",host:"",min:3,max:5,target:2,calls:40,readingLimit:40,autoBudget:true,repairs:3,manual:false,retries:3,idle:10};
export const settingsKey="board.collaboration.v1";
// One clarification, a full initial vote, then discussion + vote per extra round.
// Reserve one extra clarification and one reading retry per participant.
export function estimateBudget(s:Pick<Settings,"min"|"max">,count:number,batches:number,cloudCount=count,cloudHost=cloudCount>0){
  const host=Number(cloudHost);
  const first=(s.min+1)*cloudCount+3*host;
  const reading=batches?(batches+1)*cloudCount:0;
  const cap=(n:number)=>Math.min(5000,Math.max(40,n));
  return {first,reading,readingLimit:cap(reading+cloudCount),calls:cap(first+(s.max-s.min)*(2*cloudCount+host)+host)};
}
export function preferences() {
  try { const stored=JSON.parse(localStorage.getItem(settingsKey)??"null");
    return settingsSchema.parse({...stored,autoBudget:stored?.autoBudget??(stored?.calls===40&&stored?.readingLimit===undefined)}); }
  catch { return defaults; }
}

export const decisionSchema=z.object({
  id:z.string().uuid(),revision:z.number().int().nonnegative(),
  primary:z.number().int().min(0).max(2),backup:z.number().int().min(0).max(2).optional(),
  trigger:z.string().trim().max(600),notes:z.string().trim().max(1500),override:z.boolean()
});
export type Decision=z.infer<typeof decisionSchema>;
export type Participant={id:string; name:string; source:string; role:AgentRole; roles?:AgentRole[]};
export type Plan={title:string; method:string; pros:string; risks:string; acceptance:string};
export type Ballot={vote:keyof typeof votes; reason:string};
export type Statement={author:string; text:string};
export type Meeting={
  id:string; roomId:string; revision:number; settings:Settings; participants:Participant[];
  topic:string; context:string; brief:string; round:number; cursor:number;
  prep?:import("./space").Preparation;
  phase:"prepared"|"running"|"paused"|"question"|"decision"|"cancelled"|"approved";
  stage:keyof typeof stages; note:string; calls:number; localCalls:number; readingCalls:number; localReadingCalls:number; since:number;
  previous:Statement[]; current:Statement[]; plans:Plan[]; ballots:Ballot[][];
  decision?:Decision;
};
export function isLocalParticipant(p:Participant){return p.source.split(" · ")[0]==="Ollama";}
export function cloudDiscussionCalls(m:Meeting){return m.calls-m.localCalls;}
export function cloudReads(m:Meeting){return m.readingCalls-m.localReadingCalls;}
export function callBudget(m:Meeting){
  if(m.stage!=="prepare"){
    const used=cloudDiscussionCalls(m),limit=m.settings.calls;
    return {label:"雲端討論",used,limit,capped:used>=limit&&!isLocalParticipant(m.participants[m.cursor])};
  }
  const used=cloudReads(m),limit=m.settings.readingLimit;
  const pending=m.participants.filter((_,i)=>!m.prep?.readers[i].report);
  return {label:"雲端閱讀",used,limit,capped:used>=limit&&pending.length>0&&!pending.some(isLocalParticipant)};
}
export function activeMeeting(m?:Meeting|null):m is Meeting & {phase:"prepared"|"running"|"paused"|"question"|"decision"} {
  return !!m && m.phase!=="cancelled" && m.phase!=="approved";
}
export function unanimous(m:Meeting,index:number) {
  return m.ballots.length===m.participants.length && m.ballots.every(b=>b[index]?.vote==="yes");
}
export function formatPlan(p:Plan) {
  return [p.title,"做法　"+p.method,"優點　"+p.pros,"風險與成本　"+p.risks,"驗收　"+p.acceptance].join("\n");
}
export function outcome(m:Meeting) {
  return m.plans.map((p,i)=>p.title+" · "+(unanimous(m,i)?"全體同意":"未達共識")+"\n"+
    m.ballots.map((row,j)=>m.participants[j].name+"　"+votes[row[i].vote]+"　"+row[i].reason).join("\n")).join("\n\n");
}
export function decisionGoal(m:Meeting,d:Decision) {
  const selected=[d.primary,...(d.backup===undefined?[]:[d.backup])];
  if(m.phase!=="decision" || m.id!==d.id || m.revision!==d.revision ||
    !m.plans.length || m.ballots.length!==m.participants.length || d.primary===d.backup ||
    (d.backup!==undefined && !d.trigger.trim()) ||
    selected.some(i=>!m.plans[i] || (!d.override && !unanimous(m,i)))) return;
  return [
    "需求與補充",m.topic,"釐清紀錄",m.brief,
    m.prep?"會前調查版本 "+m.prep.version+"\n"+m.prep.readers.map((r,i)=>m.participants[i].name+"\n"+r.report).join("\n"):"",
    "核准主方案",formatPlan(m.plans[d.primary]),
    d.backup!==undefined?"備案（未授權執行）\n"+formatPlan(m.plans[d.backup])+"\n考慮切換的條件　"+d.trigger:"",
    "僅執行主方案。若有阻礙請回報，切換備案須另外取得使用者核准。",
    "團隊表決與異議",outcome(m),d.override?"使用者已考量異議並裁決。":"",
    d.notes?"使用者決策補充　"+d.notes:""
  ].filter(Boolean).join("\n\n");
}
