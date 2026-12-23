import {alive} from "./model-activity";
import {latest,type Budget} from "./context-budget";
import {redact} from "./secret";
import {UserError} from "@/lib/reply-stream";
import {priorReplies} from "./clarification-store";
import {research} from "./inquiry";
import {legacyHost} from "./ollama-host";
import {latest as coordination} from "./coordination-store";
import {isActive as coordinating,type Coordination} from "./coordination";
import {policy,remember,recall,personalContext} from "./agent-memory";
import { after } from "next/server";
import { prepare, prepareStep, inspectVersion } from "./preparation";
import { info, restrictRoom } from "./space-store";
import { canRead, readyBarrier } from "./space";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getAgent } from "./db";
import { complete } from "./chat-providers";
import { sourceLabel, replyLabel, type Member } from "./chat";
import { archivePrefix } from "./dispatch";
import { isLocalParticipant, estimateBudget, callBudget, defaults, activeMeeting, outcome, settingsSchema, stages, type Meeting, type Participant } from "./meeting";
import { agenda, applyAnswer, localFormat, nextRound } from "./meeting-logic";

const id=z.string().min(1).max(100);
const participant=z.object({id,source:z.string().min(1).max(160)});
export const openSchema=z.object({
  action:z.literal("openMeeting"),roomId:id,topic:z.string().trim().min(1).max(16000),
  version:z.string().length(64).optional(),
  participants:z.array(participant).min(2).max(12),settings:settingsSchema
});
export const meetingSchema=z.object({
  action:z.literal("meeting"),roomId:id,id:z.string().uuid(),revision:z.number().int().nonnegative(),
  command:z.enum(["pause","resume","cancel","supplement","continue","extend","proceed","beginDiscussion","keepVersion","exclude","replaceModel"]),
  answerIds:z.array(z.number().int().positive()).min(1).max(60).optional(),
  shareAnswers:z.boolean().optional(),
  text:z.string().trim().min(1).max(16000).optional()
});
const conflict=(error:string)=>Response.json({error},{status:409});
const host=globalThis as typeof globalThis & {meetingJobs?:Map<string,AbortController>};
const jobs=host.meetingJobs??=new Map<string,AbortController>();

const legacyRows=new WeakMap<Meeting,string>();
export async function readMeeting(roomId:string,db:Prisma.TransactionClient=prisma) {
  const row=await db.teamDiscussion.findUnique({where:{roomId}});
  if(!row)return null;
  const m=JSON.parse(row.content) as Meeting;
  for(const p of m.participants){
    if(isLocalParticipant(p)&&!p.source.includes(" @ ")){
      legacyRows.set(m,row.content);
      p.source+=" @ "+legacyHost();
    }
  }
  if(m.readingCalls!==undefined){
    if(m.localCalls===undefined){
      legacyRows.set(m,row.content);
      m.localCalls=m.participants.every(isLocalParticipant)?m.calls:0;
    }
    if(m.localReadingCalls===undefined){
      legacyRows.set(m,row.content);
      // Old mixed sessions lack per-call attribution. Keep their existing budget usage.
      m.localReadingCalls=m.participants.every(isLocalParticipant)?m.readingCalls:0;
    }
    return m;
  }
  // Older sessions only tracked a total. Count completed batches and confirmed
  // preparation failures. Leave unclassified calls on the discussion budget.
  let reading=0;
  if(m.prep){
    const {space}=await info(roomId,db);
    if(space?.version===m.prep.version){
      for(const r of m.prep.readers){
        reading+=space.batches.filter(batch=>batch.every(n=>r.notes[space.segments[n].key])).length;
        reading+=Number(!!r.report)+Number(!!r.active);
      }
      const logs=await db.chatMessage.findMany({where:{roomId,author:"系統",source:"討論紀錄"},
        orderBy:{id:"desc"},select:{body:true}});
      for(const {body} of logs){
        if(/^(開始團隊討論 · |會前準備 · \d+ 份檔案 · 版本 )/.test(body))break;
        if(/^.+ · 準備失敗 \d+ 次 · /.test(body))reading++;
      }
    }
  }
  m.readingCalls=Math.min(reading,m.calls);
  m.calls-=m.readingCalls;
  m.localCalls=m.participants.every(isLocalParticipant)?m.calls:0;
  m.localReadingCalls=m.participants.every(isLocalParticipant)?m.readingCalls:0;
  m.settings.autoBudget=false;
  m.settings.readingLimit=defaults.readingLimit;
  // Preserve the exact stored JSON for the revision guard until the first save.
  legacyRows.set(m,row.content);
  return m;
}

type RecordLine={body:string; actor?:Participant; source?:string; human?:boolean};
export async function record(tx:Prisma.TransactionClient,roomId:string,line:RecordLine) {
  const {actor,body,human,source}=line;
  await tx.chatMessage.create({data:{roomId,agentId:actor?.id,role:actor?.role,
    author:actor?.name??(human?"我":"系統"),source:source??(human?null:"討論紀錄"),body}});
  await tx.chatRoom.update({where:{id:roomId},data:{updatedAt:new Date()}});
}

// Compare and swap both the session and revision. Every action, including
// stopping an in-flight request, invalidates its pending output.
export async function persist(tx:Prisma.TransactionClient,prev:Meeting,next:Meeting,lines:RecordLine[],handoff?:Coordination) {
  if(prev.phase!=="running"){
    const current=await coordination(prev.roomId,tx);
    if(handoff){
      if(current?.phase!=="paused"||current.id!==handoff.id||current.revision!==handoff.revision||
        current.meetingId!==prev.id||next.phase!==prev.phase)return null;
    }else if(coordinating(current))return null;
  }
  next.revision=prev.revision+1;
  next.since=Date.now();
  const changed=await tx.teamDiscussion.updateMany({
    where:{roomId:prev.roomId,revision:prev.revision,content:legacyRows.get(prev)??JSON.stringify(prev)},
    data:{revision:next.revision,content:JSON.stringify(next)}
  });
  if(!changed.count) return null;
  if(next.prep&&next.prep!==prev.prep)await remember(tx,next,prev);
  for(const line of lines) await record(tx,prev.roomId,line);
  return next;
}
function save(prev:Meeting,next:Meeting,...lines:RecordLine[]) {
  return prisma.$transaction(tx=>persist(tx,prev,next,lines));
}
function pause(m:Meeting,note:string) {
  const prep=m.prep && structuredClone(m.prep);
  prep?.readers.forEach(r=>{delete r.active;delete r.started;});
  return save(m,{...m,prep,phase:"paused",note},{body:"討論暫停 · "+note});
}

export async function currentMeeting(roomId:string) {
  const m=await readMeeting(roomId);
  if(m?.phase!=="running" || Date.now()-m.since<6000 || alive(jobs.get(m.id),m.since)) return m;
  const stopped=await pause(m,"服務曾重啟或模型逾時，請從這一步繼續。");
  if(stopped) jobs.get(m.id)?.abort();
  return stopped??readMeeting(roomId);
}

export async function openMeeting(data:z.infer<typeof openSchema>,team:Member[]) {
  const {roomId,settings,topic}=data;
  const {space,restricted}=await info(roomId);
  if(space?.version!==data.version)return conflict("工作區已更新，請重新確認閱讀範圍。");
  if(space && (space.errors.length||!space.files.length))return conflict("請先處理工作區讀取錯誤。");
  if(space && await inspectVersion(space))return conflict("資料已變更或無法讀取，請先到專案工作區重新掃描。");
  const sharing=await policy(roomId);
  const participants:Participant[]=[];
  for(const p of data.participants) {
    const member=team.find(a=>a.id===p.id && a.status==="active" && sourceLabel(a)===p.source);
    if(!member || participants.some(a=>a.id===p.id)) return conflict("成員重複或設定已變更，請重新整理。");
    if((restricted||space?.local) && member.provider!=="ollama")return conflict("此討論串限制地端模型，請移除雲端成員。");
    if(member.provider!=="ollama"&&(sharing.mode==="local"||sharing.mode==="selected"&&!sharing.rounds))
      return conflict("請在「成員記憶」授權分享討論內容，或只使用地端成員。");
    if(space && !canRead(member))return conflict(member.name+" 未授權讀取專案資料。");
    if(!participants.length && (!member.roles.includes("pm") || settings.host && settings.host!==member.id)) return conflict("請選擇專案經理主持。");
    participants.push({...p,name:member.name,roles:member.roles,role:participants.length?member.roles[0]:"pm"});
  }
  if(settings.autoBudget){
    const estimate=estimateBudget(settings,participants.length,space?.batches.length??0,participants.filter(p=>!isLocalParticipant(p)).length,!isLocalParticipant(participants[0]));
    settings.calls=estimate.calls;
    settings.readingLimit=estimate.readingLimit;
  }
  const result=await prisma.$transaction(async tx=>{
    const room=await tx.chatRoom.findUnique({where:{id:roomId}});
    const flow=await tx.taskArtifact.findUnique({where:{id:"auto:"+roomId}});
    if(coordinating(await coordination(roomId,tx)))return null;
    const old=await readMeeting(roomId,tx);
    if(!room || room.name.startsWith(archivePrefix) || activeMeeting(old) ||
      (flow && !["done","cancelled"].includes(JSON.parse(flow.content).phase))) return null;
    const stored=await info(roomId,tx);
    if(stored.space?.version!==space?.version || stored.restricted!==restricted ||
      stored.changes.some(c=>!c.applied&&!c.reverted))return null;
    if(space?.local)await restrictRoom(roomId,tx);
    const recent=await tx.chatMessage.findMany({where:{roomId,OR:[{source:null},{source:{not:"已取代"}}]},orderBy:{id:"desc"},take:16,select:{author:true,body:true}});
    const m:Meeting={id:crypto.randomUUID(),roomId,revision:(old?.revision??0)+1,settings,participants,
      context:recent.reverse().map(r=>r.author+"　"+redact(r.body).text.slice(0,1500)).join("\n").slice(-6000),
      topic,brief:"",round:0,cursor:0,stage:"clarify",phase:"running",note:"",calls:0,localCalls:0,readingCalls:0,localReadingCalls:0,since:Date.now(),
      previous:[],current:[],plans:[],ballots:[]};
    if(old?.prep)await remember(tx,old);
    if(space){
      m.stage="prepare";m.prep=prepare(m,space);
      for(const [i,p] of participants.entries()){
        const saved=await recall(roomId,p.id,tx);
        if(saved?.version===space.version){
          const reader=m.prep.readers[i];
          reader.notes=saved.notes;
          if(saved.topic===topic&&saved.report)reader.report=saved.report;
        }
      }
    }
    const row={revision:m.revision,content:JSON.stringify(m)};
    await tx.teamDiscussion.upsert({where:{roomId},create:{roomId,...row},update:row});
    await record(tx,roomId,{body:topic,human:true});
    await record(tx,roomId,{body:(space?"會前準備 · "+space.files.length+" 份檔案 · 版本 "+space.version.slice(0,12)+" · ":"開始團隊討論 · ")+participants.map(p=>p.name).join("、")+" · 最多 "+settings.max+" 輪，雲端討論上限 "+settings.calls+" 次，地端閱讀與討論不限呼叫次數，雲端閱讀上限 "+settings.readingLimit+" 次。尚未授權開發。"});
    return m;
  });
  if(!result) return conflict("討論串已封存，或尚有未結束的討論、派工或待核准的修改。");
  schedule(result);
  return Response.json({id:result.id});
}

async function step(m:Meeting,signal:AbortSignal) {
  if(m.stage==="prepare")return prepareStep(m,signal,save);
  const {space,restricted}=await info(m.roomId);
  if(m.prep){
    if(!space || !readyBarrier(space,m.prep,m.participants.length))return pause(m,"準備紀錄不完整，討論已暫停。");
  }
  if(callBudget(m).capped) return pause(m,"輪到 "+m.participants[m.cursor].name+" 發言，雲端討論額度已用完。請增加額度或改用地端模型。");
  const actor=m.participants[m.cursor];
  const member=await getAgent(actor.id);
  if(!member || member.status!=="active" || !member.roles.includes(actor.role) || member.name!==actor.name ||
    !["codex","claude","ollama"].includes(member.provider) || sourceLabel(member as Member)!==actor.source)
    return pause(m,actor.name+" 的設定已變更，請到「成員記憶」確認模型交接。");
  if((restricted||space?.local) && member.provider!=="ollama")
    return pause(m,actor.name+" 不符合此討論串的地端限制。");
  if(m.prep && !canRead(member as Member))return pause(m,actor.name+" 的讀取授權已關閉。");
  const sharing=await policy(m.roomId);
  const limited=member.provider!=="ollama"&&sharing.mode!=="full";
  if(limited&&(sharing.mode==="local"||!sharing.rounds))
    return pause(m,"雲端討論未授權。請在「成員記憶」設定分享範圍，或改用地端模型。");
  if(signal.aborted) return null;
  const claimed=await save(m,{...m,calls:m.calls+1,localCalls:m.localCalls+Number(member.provider==="ollama")});
  if(!claimed || signal.aborted) return null;
  try {
    const agent=member as Member;
    const personal=await personalContext(m.roomId,agent,sharing,space?.version,false);
    const notes=(keep:Budget)=>[limited?"":member.notes,personal(keep)?"個人記憶（僅供參考）"+personal(keep):"",
      !limited&&claimed.prep?"我的會前筆記（僅供參考）"+latest(Object.values(claimed.prep.readers[m.cursor].notes),keep.notes).join("\n").slice(0,7000):""].filter(Boolean).join("\n");
    const view=limited?{...claimed,prep:undefined,context:""}:claimed;
    const evidence=claimed.participants.every(isLocalParticipant)&&["clarify","options","propose","critique","revise"].includes(m.stage)?await research(m.roomId,agent,m.topic+"\n"+m.brief,signal,sharing.revision):"";
    const {body,model}=await complete(agent,keep=>agenda({...view,context:latest(view.context.split("\n"),keep.history).join("\n")},notes(keep))+(keep.evidence||!evidence?evidence:"\n調查證據因篇幅省略，須標明未驗證。"),signal,{roomId:m.roomId,purpose:"discussion",retry:true,label:"團隊討論",revision:sharing.revision},localFormat(claimed));
    if(signal.aborted) return null;
    const next=structuredClone(claimed);
    const output=applyAnswer(next,actor,body.slice(0,12000));
    const label=(m.round?"第 "+m.round+" 輪 · ":"")+stages[m.stage];
    const lines:RecordLine[]=[{body:output,actor,source:label+" · "+replyLabel(agent,model)}];
    if(next.phase==="decision") lines.push({body:next.note+"\n\n"+outcome(next)});
    return await save(claimed,next,...lines);
  } catch(e) {
    if(signal.aborted) return null;
    const detail=e instanceof UserError?e.message:"模型逾時或服務中斷，請檢查連線後重試。";
    return pause(claimed,actor.name+" · "+stages[m.stage]+" · "+detail);
  }
}
function schedule(initial:Meeting) {
  const controller=new AbortController();
  jobs.set(initial.id,controller);
  after(async()=>{
    let m:Meeting|null=initial;
    try {
      while(m?.phase==="running" && !controller.signal.aborted) m=await step(m,controller.signal);
    } catch {
      if(m && !controller.signal.aborted) await pause(m,"處理中斷，請重試此步。");
    } finally {
      if(jobs.get(initial.id)===controller) jobs.delete(initial.id);
    }
  });
}

export async function controlMeeting(data:z.infer<typeof meetingSchema>,pauseRetries=2):Promise<Response> {
  const {command,text}=data;
  if(coordinating(await coordination(data.roomId)))return conflict("請先完成或停止協調。");
  const prev=await readMeeting(data.roomId);
  if(!activeMeeting(prev) || prev.id!==data.id) return conflict("這次討論已結束。");
  if(prev.revision!==data.revision && !["cancel","pause","supplement"].includes(command)) return conflict("討論已更新，請重新確認。");
  const budget=callBudget(prev);
  const next:Meeting=structuredClone(prev);
  const lines:RecordLine[]=[];
  const prep=next.prep;
  if(prep)for(const r of prep.readers){delete r.active;delete r.started;}
  if((command==="beginDiscussion"||command==="keepVersion") && prep && prev.phase==="prepared"){
    const {space}=await info(prev.roomId);
    if(!space||!readyBarrier(space,prep,next.participants.length))return conflict("還有成員未完成準備。");
    if(command==="beginDiscussion"&&await inspectVersion(space)){
      prep.changed="來源有變更，請重新掃描或沿用舊快照。";
      next.note=prep.changed;
    }else{
      prep.confirmed=true;next.phase="running";next.note="";
    }
  } else if((command==="exclude"||command==="replaceModel") && prev.phase!=="running" && text){
    const idx=next.participants.findIndex(a=>a.id===text);
    if(idx<0)return conflict("找不到成員。");
    const a=next.participants[idx];
    if(command==="exclude"){
      if(!prep||prev.stage!=="prepare"||prev.phase!=="paused")return conflict("請先暫停會前準備。");
      if(idx===0||next.participants.length<=2)return conflict("請保留主持人與至少一位成員。");
      next.participants.splice(idx,1);prep.readers.splice(idx,1);next.cursor=0;
      next.note="已依你的指示排除 "+a.name+"，繼續前請核對名單。";
    }else{
      const member=await getAgent(a.id) as Member|undefined;
      const cfg=await info(prev.roomId);
      const sharing=await policy(prev.roomId);
      if(!member||member.status!=="active"||!member.roles.includes(a.role)||(cfg.space&&!canRead(member))||
        !["ollama","claude","codex"].includes(member.provider)||
        ((cfg.space?.local||cfg.restricted||sharing.mode==="local")&&member.provider!=="ollama"))return conflict("請確認模型、角色及讀取權限。");
      next.participants[idx]={...a,name:member.name,source:sourceLabel(member),roles:member.roles};
      if(prep){delete prep.readers[idx].error;prep.readers[idx].attempts=0;}
      lines.push({body:member.name+" 改用 "+sourceLabel(member)+"，沿用個人筆記與討論進度。"});
    }
  } else if(command==="cancel") {
    next.phase="cancelled"; next.note="討論已結束，未啟動開發。";
  } else if(command==="pause" && prev.phase==="running") {
    next.phase="paused"; next.note="已暫停，繼續時會重新呼叫尚未完成的成員。";
  } else if(command==="resume" && prev.phase==="paused" && !budget.capped) {
    next.phase="running";next.note="";
  } else if(command==="extend" && prev.phase==="paused" && budget.capped && budget.limit<5000) {
    next.settings[prev.stage==="prepare"?"readingLimit":"calls"]=Math.min(5000,budget.limit+10); next.phase="running";next.note="";
  } else if(command==="proceed" && prev.phase==="question") {
    next.phase="running";next.note="";next.stage="propose";next.round=1;
    if(data.answerIds){
      const ids=new Set(data.answerIds);
      const replies=(await priorReplies(prisma,prev)).filter(r=>ids.has(r.id));
      if(replies.length!==data.answerIds.length)return conflict("只能沿用這次釐清後回給主持人的訊息，請重新確認。");
      if(next.participants.some(p=>!isLocalParticipant(p))&&!data.shareAnswers)
        return conflict("請先確認可以將所選原文分享給雲端成員。");
      const answers=replies.map(r=>"#"+r.id+"　"+r.body).join("\n");
      const topic=next.topic+"\n主持人原問題　"+prev.note+"\n使用者確認沿用的原文（依發言順序）\n"+answers+
        "\n以明確回答為準，疑問及推測不視為決定，未確認處列為假設。";
      if(topic.length>24000)return conflict("原需求與所選回答合計過長，請減少選取或使用「補充需求」。");
      next.topic=topic;
      lines.push({body:"已確認沿用 "+replies.map(r=>"#"+r.id).join("、")+"，保留閱讀進度並開始提案。",human:true});
    }else{
      next.topic+="\n尚待釐清　"+prev.note+"\n使用者要求先依現有資訊提案，明列假設。";
      lines.push({body:"依現有資訊開始提案，未確認處請列為假設。",human:true});
    }
  } else if(command==="supplement" && text) {
    if(prev.phase==="question") next.topic+="\n主持人提問　"+prev.note;
    if(next.topic.length+text.length>24000) return conflict("需求與補充合計過長，請縮短內容。");
    next.topic+="\n使用者補充　"+text;
    lines.push({body:text,human:true});
    if(prep){
      const {space}=await info(prev.roomId);
      if(!space || space.version!==prep.version)return conflict("快照版本已變更。");
      next.prep=prepare(next,space,prep);
    }
    Object.assign(next,{phase:"running",stage:prep?"prepare":"clarify",round:0,cursor:0,note:"",brief:"",previous:[],current:[],plans:[],ballots:[]});
  } else if(command==="continue" && prev.phase==="decision" && prev.round<8) {
    next.settings.max=prev.round+1;
    nextRound(next);
  } else return conflict("目前階段無法執行此操作，請重新確認。");
  if(next.phase==="running"&&next.prep && (command==="resume"||command==="extend")){
    for(const r of next.prep.readers) {r.attempts=0;delete r.error;}
  }
  if(command!=="replaceModel")lines.push({body:next.note||({beginDiscussion:"已確認開始討論。",keepVersion:"依你的決定沿用原快照。",replaceModel:"重新指定模型。",exclude:"調整名單。",proceed:"開始獨立提案。",resume:"繼續討論",continue:"再討論一輪並重新表決",extend:"已提高"+budget.label+"呼叫上限至 "+callBudget(next).limit,
    supplement:"已補充需求，重新釐清與提案，先前投票失效。"} as Record<string,string>)[command]});
  const saved=await save(prev,next,...lines);
  // A reader may have saved a batch between readMeeting and save. Recheck the
  // same meeting and its phase, without repeating any model call.
  if(!saved&&command==="pause"&&pauseRetries>0)return controlMeeting(data,pauseRetries-1);
  if(!saved) return conflict("討論進度已改變，請再試一次。");
  jobs.get(prev.id)?.abort();
  if(saved.phase==="running") schedule(saved);
  return Response.json({id:next.id});
}
