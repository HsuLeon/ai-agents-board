import {full,type Budget} from "./context-budget";
import {UserError} from "@/lib/reply-stream";
import {priorReplies} from "./clarification-store";
import {clarificationContext} from "./clarification";
import {research,scopeFor} from "./inquiry";
import {investigate} from "./coordination-search";
import {after} from "next/server";
import {z} from "zod";
import type {Prisma} from "@prisma/client";
import {prisma} from "./prisma";
import {getAgent} from "./db";
import {policy,recall} from "./agent-memory";
import {available,sourceLabel,type Member} from "./chat";
import {complete,checkHealth} from "./chat-providers";
import {archivePrefix} from "./dispatch";
import {readMeeting} from "./meeting-runner";
import {activeMeeting,type Meeting} from "./meeting";
import {info,restrictRoom} from "./space-store";
import {canRead,reference,type Space} from "./space";
import {OllamaIdleError} from "./reply-stream";
import {advance,create,latest,reportActivity,clearActivity} from "./coordination-store";
import {logReply,preserveSuggestion} from "./reply-log";
import {stages,maxEvidence,requestLabel,isCoordinationCommand,suggestedHost,speaker,isActive,type Coordination,type Seat,type ReadingRecord} from "./coordination";
import {applyTurn,buildPrompt,FormatError} from "./coordination-logic";

const id=z.string().min(1).max(100);
export const coordinationSchema=z.object({
  action:z.literal("coordinate"),roomId:id,
  command:z.enum(["start","pause","resume","cancel","extend"]),
  id:z.string().uuid().optional(),revision:z.number().int().min(0).optional(),
  trigger:z.enum(["manual","command"]).optional(),
  questionId:z.number().int().positive().optional(),topic:z.string().trim().min(1).max(4000).optional(),
  host:z.object({id,source:z.string().min(1).max(160)}).optional(),
  version:z.string().length(64).optional(),meetingId:z.string().uuid().optional(),
  policyRevision:z.number().int().min(0).optional(),
  wantsTasks:z.boolean().optional(),
  liveSearch:z.boolean().default(false),
  cloudConsent:z.boolean().default(false),
  limit:z.number().int().min(1).max(500).default(20),supplement:z.string().trim().max(2000).optional()
});
type Input=z.infer<typeof coordinationSchema>;
type DB=Prisma.TransactionClient;
const globals=globalThis as typeof globalThis & {coordJobs?:Map<string,AbortController>};
const jobs=globals.coordJobs??=new Map<string,AbortController>();
const conflict=(error:string)=>Response.json({error},{status:409});
const reason=(e:unknown)=>e instanceof UserError?e.message:"協調中斷，請檢查模型後再繼續。";

async function context(c:Coordination,db:DB){
  const room=await db.chatRoom.findUnique({where:{id:c.roomId}});
  if(!room||room.name.startsWith(archivePrefix))throw new UserError("請使用尚未封存的討論串。");
  const meeting=await readMeeting(c.roomId,db);
  const current=activeMeeting(meeting)?meeting:undefined;
  const flow=await db.taskArtifact.findUnique({where:{id:"auto:"+c.roomId}});
  if(current?.phase==="running"||flow&&JSON.parse(flow.content).phase==="running")
    throw new UserError("請先暫停正式討論或派工。");
  if(c.meetingId!==current?.id)throw new UserError("正式討論已切換，請停止並重新建立協調。");
  const cfg=await info(c.roomId,db);
  if(cfg.space?.version!==c.version)throw new UserError("快照已變更，請重新選擇引用資料。");
  const sharing=await policy(c.roomId,db);
  if(c.shared){
    if(cfg.restricted||cfg.space?.local||sharing.mode==="local"||sharing.mode==="selected"&&!sharing.rounds)
      throw new UserError("雲端協調未授權，請檢查工作區與成員記憶。");
    if(c.policyRevision!==sharing.revision)throw new UserError("分享設定已變更。請停止本次協調並重新確認分享範圍。");
  }
  for(const p of c.members){
    if(current&&!current.participants.some(a=>a.id===p.id&&a.name===p.name&&a.source===p.source))
      throw new UserError(p.name+" 未在目前名單內，請先確認模型交接。");
  }
  return {sharing,space:cfg.space,meeting:current??null};
}
async function references(c:Coordination,db:DB){
  const rows=await db.chatMessage.findMany({where:{roomId:c.roomId,id:{in:c.sourceIds}},orderBy:{id:"asc"},
    select:{id:true,author:true,body:true,agentId:true,source:true}});
  if(rows.length!==c.sourceIds.length||rows.some(r=>!r.agentId&&r.author!=="我"))
    throw new UserError("有引用不屬於本串或不是成員發言。");
  if(rows.reduce((sum,r)=>sum+r.body.length,0)>maxEvidence)throw new UserError("引用過長，請縮小範圍。");
  const lastReport=[...rows].reverse().find(r=>r.source?.startsWith("協調報告 · "));
  return rows.map(({id,author,body})=>({id,author,body,previousReport:id===lastReport?.id||undefined}));
}
function matches(a:Member|undefined,p:Seat,c:Coordination){
  return !!a&&a.status==="active"&&a.name===p.name&&a.provider===p.provider&&sourceLabel(a)===p.source&&
    p.roles.every(r=>a.roles.includes(r))&&(!c.version||canRead(a));
}
// Index only the bound snapshot, never the live filesystem. The meeting can
// retain matching segments after a rebind even before its archive is updated.
async function readingContext(s:Space,m:Meeting|null,roomId:string,id:string,db:DB){
  const current=m?.prep?.version===s.version?m.prep.readers[m.participants.findIndex(p=>p.id===id)]:undefined;
  const saved=await recall(roomId,id,db);
  const archive=saved?.version===s.version?saved:undefined;
  const notes={...archive?.notes,...current?.notes};
  // Same files can serve different goals. A missing current report is not a vote of readiness.
  const report=current?current.report:archive?.report;
  const indices=s.segments.flatMap((p,i)=>notes[p.key]?[i]:[]);
  return {notes,report,indices};
}
async function readingRecord(s:Space,m:Meeting|null,c:Coordination,db:DB):Promise<ReadingRecord>{
  const readers:ReadingRecord["readers"]=[];
  const catalog=s.segments.slice(0,40).map((p,i)=>(i+1)+". "+reference(s,p).slice(-120));
  for(const a of c.members){
    const {indices,report}=await readingContext(s,m,c.roomId,a.id,db);
    readers.push({id:a.id,count:indices.length,segments:indices.filter(i=>i<catalog.length).map(i=>i+1),report:!!report});
  }
  return {total:s.segments.length,files:s.files.length,catalog,readers};
}

async function start(data:Input,team:Member[]){
  const {topic,host,roomId,policyRevision}=data;
  if(!topic||!host||policyRevision===undefined)throw new UserError("請指定召集人與協調目標。");
  // Older clients could silently classify a normal question as a command.
  if(data.questionId && data.trigger)throw new UserError("請使用原提問確認協調。");
  if(!data.questionId && !data.trigger)throw new UserError("缺少協調啟動方式，請重新整理網站再送出。");
  if(data.trigger==="command" && !isCoordinationCommand(topic))throw new UserError("找不到有效的協調指令。");
  const health=await checkHealth(team);
  return prisma.$transaction(async tx=>{
    const meeting=await readMeeting(roomId,tx);
    const current=activeMeeting(meeting)?meeting:undefined;
    const cfg=await info(roomId,tx);
    const sharing=await policy(roomId,tx);
    if(sharing.revision!==policyRevision)throw new UserError("分享設定已變更，請重新整理。");
    if(data.liveSearch&&!cfg.space&&!await scopeFor(roomId))throw new UserError("請先綁定要搜尋的工作區。");
    const cloudOK=!data.liveSearch&&!cfg.restricted&&!cfg.space?.local&&(sharing.mode==="full"||sharing.mode==="selected"&&sharing.rounds);
    const omitted:string[]=[];
    const members:Seat[]=[];
    const roster=current?.participants??team.filter(a=>a.status==="active").map(a=>({id:a.id,name:a.name,source:sourceLabel(a)}));
    for(const p of [...roster].sort((a,b)=>Number(b.id===host.id)-Number(a.id===host.id))){
      const a=team.find(m=>m.id===p.id);
      const why=!a||a.status!=="active"||a.name!==p.name||sourceLabel(a)!==p.source?"成員設定已變更":
        a.provider!=="ollama"&&!cloudOK?(data.liveSearch?"原始碼檢索限地端":"未授權雲端協調"):(cfg.space||data.liveSearch)&&!canRead(a)?"未授權讀取":!available(a,health)?"模型未連線":members.length>=12?"超出人數上限":"";
      if(why||!a){omitted.push(p.name+"（"+why+"）");continue;}
      members.push({id:a.id,name:a.name,provider:a.provider,source:p.source,roles:a.roles});
    }
    if(members[0]?.id!==host.id||members[0].source!==host.source)throw new UserError("指定成員無法主持，請檢查成員、模型及雲端討論權限。");
    const shared=members.some(m=>m.provider!=="ollama");
    const restricted=shared&&sharing.mode!=="full";
    const question=data.questionId?await tx.chatMessage.findFirst({where:{id:data.questionId,roomId,author:"我",agentId:null}}):null;
    if(data.questionId){
      const target=question&&suggestedHost(question.targets);
      if(!target||question.body!==topic||target.id!==host.id||target.source!==host.source||
        target.meetingId!==data.meetingId||target.version!==data.version||target.sharingRevision!==policyRevision||
        await tx.chatMessage.count({where:{replyTo:data.questionId}}))
        throw new UserError("原提問已處理或授權、成員、工作區已變更，請重新確認。");
    }
    const recent=await tx.chatMessage.findMany({where:{roomId,AND:[{OR:[{source:null},{source:{not:"已取代"}}]}],id:data.questionId?{lt:data.questionId}:undefined,OR:[{agentId:{not:null}},{author:"我"}]},
      orderBy:{id:"desc"},take:60,select:{id:true,author:true,agentId:true,body:true,targets:true,replyTo:true,source:true}});
    // Only public meeting statements may cross into a restricted cloud round.
    // In particular never include private questions, prior summaries or file attachments.
    const allowed=restricted?recent.filter(m=>m.agentId&&m.replyTo===null&&
      /^(第 \d+ 輪 · |釐清需求 · |整理方案 · |彙整決策 · )/.test(m.source??"")):recent;
    const group=allowed.find(m=>!m.agentId&&JSON.parse(m.targets).length>1);
    const candidates:number[]=[];
    let remaining=maxEvidence;
    const thread=group?[group,...allowed.filter(m=>m.replyTo===group.id)]:[];
    const replies=current?.phase==="question"&&!restricted
      ? clarificationContext(await priorReplies(tx,current,data.questionId)) : [];
    const lastReport=allowed.find(m=>m.source?.startsWith("協調報告 · "));
    const priority=[...replies,...(lastReport?[lastReport]:[]),...thread,...allowed];
    for(const m of priority){
      if(candidates.includes(m.id)||m.body.length>remaining)continue;
      candidates.push(m.id);remaining-=m.body.length;
    }
    const c:Coordination={roomId,id:crypto.randomUUID(),anchor:0,revision:0,updated:Date.now(),topic,
      wantsTasks:data.wantsTasks??/派工草案|任務清單|分工清單|工作清單|逐項核准/.test(topic),
      liveSearch:data.liveSearch,groupIds:thread.map(m=>m.id).filter(id=>candidates.includes(id)),
      sourceIds:candidates,candidates,restricted,omitted,members,shared,version:data.version,meetingId:data.meetingId,policyRevision,
      phase:"running",stage:"select",round:1,queue:[],checks:[],draft:"",note:"",notes:[],turns:[],local:0,cloud:0,limit:data.limit};
    if(current && replies.length)c.clarification={question:current.note,replyIds:replies.map(r=>r.id)};
    await context(c,tx);
    if(cfg.space&&!restricted)c.reading=await readingRecord(cfg.space,current??null,c,tx);
    if(cfg.space?.local)await restrictRoom(roomId,tx);
    if(question){
      const updated=await tx.chatMessage.updateMany({where:{roomId,id:question.id,targets:question.targets},
        data:{source:requestLabel,targets:"[]"}});
      if(!updated.count)throw new UserError("原提問已處理。");
      c.anchor=question.id;
      await preserveSuggestion(tx,roomId,c.anchor,suggestedHost(question.targets)?.suggestion);
      await logReply(tx,roomId,c.anchor,{label:"你已確認協調"});
    }else{
      const row=await tx.chatMessage.create({data:{roomId,author:"我",source:requestLabel,body:topic}});
      c.anchor=row.id;
      await logReply(tx,roomId,c.anchor,{
        label:data.trigger==="command"?"你使用了協調指令":"你指定主持協調",
        detail:data.trigger==="command"?"自主判斷模式下使用 /協調 或 /coordinate":"主持協調模式"
      });
    }
    await create(tx,c);
    await logReply(tx,roomId,c.anchor,{
      label:members[0].name+" 開始主持協調",
      detail:[members[0].source, data.liveSearch?"本次授權唯讀搜尋原始碼":"",shared?"含雲端成員":"僅地端"].filter(Boolean).join(" · ")
    });
    await tx.chatRoom.update({where:{id:roomId},data:{updatedAt:new Date()}});
    return c;
  });
}
function pause(c:Coordination,note:string){return advance(c,{...c,phase:"paused",note});}
async function step(c:Coordination,signal:AbortSignal){
  const p=c.members[speaker(c)-1],local=p.provider==="ollama";
  if(!local&&c.cloud>=c.limit)return pause(c,"本次協調的雲端額度已用完。");
  const a=await getAgent(p.id) as Member|undefined;
  if(!a||!matches(a,p,c))return pause(c,p.name+" 的模型、角色或權限已變更，請還原或重新發起協調。");
  const {sharing,space,meeting}=await context(c,prisma);
  if(c.investigation&&!c.investigation.result){
    if(speaker(c)!==c.investigation.target)throw new UserError("檢索成員或範圍已變更。");
    const result=await investigate(c,space??undefined,signal,a);
    signal.throwIfAborted();
    await context(c,prisma);
    return advance(c,{...c,investigation:{...c.investigation,result}});
  }
  const refs=await references(c,prisma);
  // Never implicitly forward private memory via a local speaker to a restricted cloud participant.
  const entry=sharing.entries.find(e=>e.id===p.id);
  let memory=entry?.approved??"";
  if(!c.restricted){
    const parts=[a.notes,entry?.pin,memory];
    if(space){
      const {notes,indices,report}=await readingContext(space,meeting,c.roomId,p.id,prisma);
      if(report)parts.push("同版歷次報告（依本次需求重新判斷）",report.slice(0,2400));
      const excerpts=indices.map(i=>"[段"+(i+1)+"] "+reference(space,space.segments[i]).slice(-100)+" "+notes[space.segments[i].key]);
      if(excerpts.length)parts.push("同版個人筆記節錄",excerpts.join("\n").slice(0,4500));
    }
    memory=parts.filter(Boolean).join("\n");
  }
  const base=buildPrompt(c,refs,memory,full);
  const {format}=base;
  const render=(keep:Budget)=>keep.history===1&&keep.notes===1&&keep.evidence===1?base.prompt:
    buildPrompt(c,refs,keep.notes?memory:(c.restricted?entry?.approved??"": [a.notes,entry?.pin,entry?.approved].filter(Boolean).join("\n")),keep).prompt;
  signal.throwIfAborted();
  const claimed=await advance(c,{...c,local:c.local+Number(local),cloud:c.cloud+Number(!local)});
  if(!claimed)return null;
  try{
    signal.throwIfAborted();
    const evidence=c.liveSearch&&!c.shared&&c.stage==="exchange"?await research(c.roomId,a,[c.topic,c.queue[0].question,JSON.stringify(c.investigation?.result?.matches.map(m=>({term:m.term,count:m.count,provided:m.provided})))].join("\n"),signal,sharing.revision,true):"";
    if(local)reportActivity(claimed,"waiting");
    const {body}=await complete(a,keep=>render(keep)+(keep.evidence?evidence:evidence?"\n補充調查因篇幅略去，請註明限制。":""),signal,
      {roomId:c.roomId,purpose:"discussion",label:"協調 · "+stages[c.stage],repeated:!!claimed.note,revision:sharing.revision},format,
      local ? event=>reportActivity(claimed,event.stage) : undefined);
    signal.throwIfAborted();
    await context(claimed,prisma);
    const next=structuredClone(claimed);
    const final=applyTurn(next,body);
    next.note="";
    return await advance(claimed,next,final);
  }catch(e){
    if(signal.aborted)return null;
    if(local && e instanceof OllamaIdleError){
      const message=stages[c.stage]+" · "+e.message;
      if(!claimed.note)return advance(claimed,{...claimed,note:"逾時後自動重試一次。"+message});
      return pause(claimed,message+"已重試一次，請檢查主機或更換模型後繼續。");
    }
    if(e instanceof FormatError&&!claimed.note)
      return advance(claimed,{...claimed,note:"自動重試一次。"+e.message});
    return pause(claimed,stages[c.stage]+" · "+reason(e));
  }finally{
    clearActivity(claimed);
  }
}
function schedule(initial:Coordination){
  const controller=new AbortController();
  jobs.set(initial.id,controller);
  after(async()=>{
    let current:Coordination|null=initial;
    try{
      while(current?.phase==="running"&&!controller.signal.aborted)current=await step(current,controller.signal);
    }catch(e){
      if(current&&!controller.signal.aborted)await pause(current,reason(e));
    }finally{
      if(jobs.get(initial.id)===controller)jobs.delete(initial.id);
    }
  });
}
export async function currentCoordination(roomId:string){
  const c=await latest(roomId);
  if(c?.phase!=="running"||jobs.has(c.id)||Date.now()-c.updated<5000)return c;
  return await pause(c,"服務已重啟，已保留完成的發言。")??latest(roomId);
}
export async function coordinate(data:Input,team:Member[]){
  try{
    if(data.command==="start"){
      const c=await start(data,team);
      schedule(c);
      return Response.json({id:c.id});
    }
    const c=await latest(data.roomId);
    if(!c||!isActive(c)||c.id!==data.id)return conflict("本次協調已結束或切換。");
    const next=structuredClone(c);
    if(data.command==="pause"||data.command==="cancel"){
      if(data.command==="pause"&&c.phase!=="running")return conflict("已暫停。");
      next.phase=data.command==="pause"?"paused":"cancelled";
      next.note=next.phase==="paused"?"已保留完成的發言，繼續時只重試未完成的步驟。":"已停止協調，未產生新決議。";
    }else{
      if(c.revision!==data.revision||c.phase!=="paused")return conflict("進度已變更，請重新整理。");
      await context(c,prisma);
      const capped=c.members[speaker(c)-1].provider!=="ollama"&&c.cloud>=c.limit;
      if(data.command==="extend"){
        if(!capped||c.limit>=500)return conflict("無法增加協調額度。");
        next.limit=Math.min(c.limit+10,500);
      }else if(capped)return conflict("請先增加本次雲端協調額度。");
      if(data.supplement){
        if(c.notes.length>=5)return conflict("已達五次補充上限，請另開協調。");
        if(c.shared&&!data.cloudConsent)return conflict("請確認補充內容可分享給雲端。");
        if(!next.investigation?.result)delete next.investigation;
        next.notes.push(data.supplement);delete next.stopReason;next.checks=[];next.queue=[];next.followUps=[];next.stage=c.stage==="select"?"select":"plan";
      }
      next.phase="running";next.note="";
    }
    const saved=await advance(c,next);
    if(!saved)return conflict("成員剛完成發言，請重新操作。");
    jobs.get(c.id)?.abort();
    if(saved.phase==="running")schedule(saved);
    return Response.json({id:c.id});
  }catch(e){return conflict(reason(e));}
}
