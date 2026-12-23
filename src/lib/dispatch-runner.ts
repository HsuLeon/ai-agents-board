import {alive} from "./model-activity";
import {latest,type Budget} from "./context-budget";
import {redact} from "./secret";
import {UserError} from "@/lib/reply-stream";
import {lockProject,lockTask,writeState} from "./board-write";
import {latest as coordination} from "./coordination-store";
import {isActive as coordinating} from "./coordination";
import {policy} from "./agent-memory";
import { after } from "next/server";
import type { Prisma } from "@prisma/client";
import {info,restrictRoom} from "./space-store";
import {canRead,readyBarrier} from "./space";
import { activeMeeting, decisionGoal, decisionSchema } from "./meeting";
import { readMeeting, persist } from "./meeting-runner";
import { z } from "zod";
import { prisma } from "./prisma";
import { getAgent } from "./db";
import { complete, checkHealth } from "./chat-providers";
import { build, casesFrom, Diagnostic, msvc, pack, sourceFor, testBuild, writeSource } from "./project-tools";
import { available, replyLabel, sourceLabel, type Member } from "./chat";
import { archivePrefix, boardStatus, flowLabel, steps, workingRole, stageLabel, missingTools, type Flow, type FlowResumePlan, type ResumePhase, type Roster } from "./dispatch";

const entry = z.object({id:z.string().min(1), name:z.string().min(1), source:z.string().min(1)});
export const startSchema = z.object({
  action:z.literal("startFlow"),projectId:z.string().optional(), key:z.string().uuid(), title:z.string().trim().min(1).max(60),
  goal:z.string().trim().max(100000), needProof:z.boolean(),
  roomId:z.string().min(1).max(100).optional(), decision:decisionSchema.optional(),
  repairs:z.number().int().min(0).max(5).optional(),
  project:z.object({recipe:z.enum(["typescript","win32"]),builder:z.enum(["engineer","reviewer"])}).optional(),
  roster:z.object({pm:entry,engineer:entry,reviewer:entry,qa:entry})
});
export const controlSchema = z.object({
  action:z.literal("controlFlow"), roomId:z.string().min(1), taskId:z.string().min(1),
  revision:z.number().int().nonnegative(), command:z.enum(["cancel","retry","verify","accept","previewResume","resume"]),
  proof:z.string().trim().min(1).max(3000).optional()
});
const host = globalThis as typeof globalThis & {boardJobs?:Map<string,AbortController>};
const jobs = host.boardJobs ??= new Map<string,AbortController>();
const artifact = (roomId:string) => "auto:"+roomId;
const conflict = (error:string) => Response.json({error},{status:409});

async function readFlow(roomId:string) {
  const row = await prisma.taskArtifact.findUnique({where:{id:artifact(roomId)}});
  return row ? JSON.parse(row.content) as Flow : null;
}

async function resolveMember(f:Flow) {
  const roster=f.roster;
  const role=workingRole(f);
  const expected = roster[role];
  const m = await getAgent(expected.id);
  if (!m || !m.roles.includes(role) || m.status!=="active" || m.name!==expected.name ||
      !["ollama","claude","codex"].includes(m.provider) || sourceLabel(m as Member)!==expected.source) {
    throw new UserError(expected.name+" 的角色、狀態或來源已變更。請還原設定或重新立案。");
  }
  const cfg=await info(f.roomId);
  if((cfg.restricted||cfg.space?.local)&&m.provider!=="ollama" || cfg.space&&!canRead(m as Member))throw new UserError("工作區讀取授權或地端限制不符。");
  if(m.provider!=="ollama"&&(await policy(f.roomId)).mode!=="full")throw new UserError("雲端派工需完整分享授權。");
  if(f.project) {
    const missing=missingTools(m as Member,f.project,role);
    if(missing.length) throw new UserError(m.name+" 已關閉"+missing.join("、")+"。請檢查權限後重試。");
  }
  return m as Member;
}

export async function startFlow(data:z.infer<typeof startSchema>, team:Member[]) {
  const taskId = "job-"+data.key;
  const old = await prisma.task.findUnique({where:{id:taskId,projectId:data.projectId},select:{roomId:true}});
  if (old?.roomId) return Response.json({roomId:old.roomId});
  if(data.decision && !data.roomId) return conflict("請回到原討論串確認。");
  if(!data.decision && (!data.goal || data.goal.length>16000)) return conflict("請填寫需求，最多 16,000 字。");
  if (data.title.startsWith(archivePrefix)) return conflict("請改用未封存的名稱。");
  if(data.project && data.needProof) return conflict("自動建置不需要手動暫停。");
  const usesCloud=Object.values(data.roster).some(a=>!team.some(m=>m.id===a.id&&m.provider==="ollama"));
  if(usesCloud&&(!data.roomId||(await policy(data.roomId)).mode!=="full"))
    return conflict("雲端派工需先在指定討論串的「成員記憶」開啟完整分享，或改用全地端團隊。");
  const health = await checkHealth(team);
  for (const {role} of steps) {
    const person = data.roster[role];
    const agent=team.find(a => a.id===person.id && a.name===person.name && a.roles.includes(role) &&
      available(a,health) && sourceLabel(a)===person.source);
    if (!agent) {
      return conflict(person.name+" 無法接單，請檢查成員與連線。");
    }
    if(data.project) {
      const missing=missingTools(agent,data.project,role);
      if(missing.length) return conflict(agent.name+" 未授權"+missing.join("、")+"。");
    }
  }
  if(data.project?.recipe==="win32" && !await msvc(AbortSignal.timeout(10000)).catch(()=>null)) {
    return conflict("無法使用 MSVC，請安裝 Windows C++ x64 建置工具及 Windows SDK。");
  }
  const f = await prisma.$transaction(async tx => {
    const room=data.roomId?await tx.chatRoom.findUnique({where:{id:data.roomId}}):await tx.chatRoom.create({data:{name:data.title,projectId:data.projectId!}});
    if(!room || room.name.startsWith(archivePrefix)) return null;
    const roomId=room.id;
    await lockProject(tx,room.projectId);
    if(coordinating(await coordination(roomId,tx)))return null;
    const meeting=await readMeeting(roomId,tx);
    const cfg=await info(roomId,tx);
    if(cfg.space && !data.decision)return null;
    if(usesCloud&&(await policy(roomId,tx)).mode!=="full")return null;
    if(cfg.restricted || cfg.space?.local){
      if(usesCloud)return null;
      await restrictRoom(roomId,tx);
    }
    if(cfg.space && (!meeting?.prep||!readyBarrier(cfg.space,meeting.prep,meeting.participants.length)||
      Object.values(data.roster).some(a=>!team.some(m=>m.id===a.id&&canRead(m)))))return null;
    const oldFlow=await tx.taskArtifact.findUnique({where:{id:artifact(roomId)}});
    if(oldFlow && !["done","cancelled"].includes(JSON.parse(oldFlow.content).phase)) return null;
    let goal=data.goal;
    if(data.decision) {
      if(!meeting || data.roster.pm.id!==meeting.participants[0].id) return null;
      const approved=decisionGoal(meeting,data.decision);
      if(!approved || approved!==goal) return null;
      goal=approved;
      if(!await persist(tx,meeting,{...meeting,phase:"approved",decision:data.decision,note:"已核准開發"},[
        {body:"已核准主方案「"+meeting.plans[data.decision.primary].title+"」，建立任務「"+data.title+"」。"}
      ])) return null;
    } else if(activeMeeting(meeting)) return null;
    if(oldFlow) await tx.taskArtifact.update({where:{id:oldFlow.id},data:{id:"past:"+oldFlow.taskId}});
    const state:Flow = {taskId,roomId,phase:"running",index:0,revision:0,changes:0,roster:data.roster,
      meetingId:data.decision?.id,history:[],repairs:data.repairs,project:data.project,needProof:data.needProof,note:"",started:Date.now()};
    await tx.chatMessage.create({data:{roomId,author:"我",body:goal}});
    await tx.task.create({data:{
      id:taskId,roomId,projectId:room.projectId,title:data.title,currentOwnerAgentId:data.roster.pm.id,currentOwnerRole:"pm",
      context:{create:{goal,background:data.decision?"團隊討論後核准派工":data.roomId?"討論串內自動派工":"獨立的自動派工討論"}},
      artifacts:{create:{id:artifact(roomId),type:"log",title:"自動派工進度",content:JSON.stringify(state)}},
      transitions:{create:{actorType:"human",toStatus:"planning",reason:"啟動自動派工"}}
    }});
    await tx.taskMember.createMany({data:Object.values(data.roster).map(a=>({agentId:a.id,taskId})),skipDuplicates:true});
    return state;
  });
  if(!f) return conflict("方案或討論狀態已變更，請確認表決、主持人及核准內容後再試。");
  schedule(f);
  return Response.json({roomId:f.roomId,taskId});
}

// The saved version and chat output change in the same transaction. A stopped
// or superseded run cannot append a late reply or trigger another handoff.
async function advance(prev:Flow, change:Partial<Flow>, output?:string, proof?:string,
  meta:{source?:string;release?:{title:string;sha256:string};tool?:boolean;resuming?:boolean}={}) {
  const {roomId,taskId} = prev;
  const next:Flow = {...prev,...change,revision:prev.revision+1,started:Date.now(),history:[...prev.history]};
  const role=workingRole(prev);
  const actor = prev.roster[role];
  const active = next.phase==="running";
  const owner = workingRole(next);
  return prisma.$transaction(async tx => {
    if(next.phase==="running"&&prev.phase!=="running"&&coordinating(await coordination(roomId,tx)))return null;
    if (meta.resuming && await resumeBlock(prev,tx)) return null;
    const task=await lockTask(tx,taskId,"chat");
    const where = {id:artifact(roomId),taskId,content:JSON.stringify(prev)};
    const claimed = await tx.taskArtifact.updateMany({where,data:{content:JSON.stringify(next)}});
    if (!claimed.count) return null;
    if (output || proof) {
      const msg = await tx.chatMessage.create({data:{roomId, body:output || "本機驗證紀錄\n"+proof,
        author:output ? actor.name : "我", role:output ? role : null,
        agentId:output ? actor.id : null, source:output ? (meta.source??actor.source) : null}});
      next.history.push(msg.id);
      await tx.taskArtifact.update({where:{id:artifact(roomId)},data:{content:JSON.stringify(next)}});
    }
    if(prev.project && next.index===1 && !next.output && prev.output) {
      await tx.taskArtifact.deleteMany({where:{id:"release:"+taskId,taskId}});
    }
    if(meta.release) {
      await tx.taskArtifact.upsert({where:{id:"release:"+taskId},
        create:{id:"release:"+taskId,taskId,type:"file",createdByAgentId:actor.id,title:meta.release.title,content:JSON.stringify(meta.release)},
        update:{title:meta.release.title,content:JSON.stringify(meta.release)}});
    }
    const label = flowLabel(next);
    if (output && role==="qa" && !meta.tool && (!prev.project || prev.checks)) {
      await tx.qaReport.create({data:{taskId,agentId:actor.id,summary:output,
        recommendation:next.index===1 || /^REVISE\b/i.test(output) ? "fail" : next.unverified ? "needs_human_review" : "pass"}});
    }
    await writeState(tx,task,{
      status:boardStatus(next), currentOwnerAgentId:active ? next.roster[owner].id : null,
      currentOwnerRole:active ? owner : null,
      transitions:{create:{fromStatus:boardStatus(prev),toStatus:boardStatus(next),
        actorType:output ? "agent" : meta.resuming ? "human" : "system",
        actorAgentId:output ? actor.id : null,reason:(meta.resuming ? "恢復派工 · " : "")+label+" "+next.note}},
      ...(output ? {progressReports:{create:{agentId:actor.id,workerStatus:"progress_reported",
        summary:stageLabel(prev)+"回覆已記錄",nextAction:label,handoffReady:true}}} : {}),
      ...(next.phase==="done" ? {acceptanceReports:{create:{summary:"使用者確認交付",decision:"accepted"}}} : {})
    });
    await tx.chatRoom.update({where:{id:roomId},data:{updatedAt:new Date()}});
    return next;
  });
}

const instructions = [
  "列出最小可交付範圍、團隊分工、驗收條件。不要擴增需求。下一步由系統交給工程師。",
  "依照需求與審查意見交付完整可用的實作，附檔名和建置方式。若為 Windows C++ 視窗，使用原生 Win32、Unicode、wWinMain、MSVC、單一 main.cpp，完整程式碼放在一個 cpp 程式碼區塊。不要加其他功能。",
  "審核最新的實作。若有阻擋交付的具體缺陷，第一行只寫 REVISE，後面給出修正要求。否則第一行只寫 PASS，再簡述依據。未執行的測試交給 QA。",
  "根據實作和可用的實測紀錄，逐項核對驗收條件。列出哪些實測已證實及哪些尚未驗證。若有明確的程式缺陷，第一行只寫 REVISE，後面說明原因。否則第一行只寫 PASS 或 UNVERIFIED。",
  "根據所有已交付成果、審查與測試紀錄做簡短結案報告，清楚列出可用檔案及待驗事項，請使用者驗收。不得捏造路徑、測試或執行結果。"
];

async function promptFor(f:Flow, member:Member) {
  const task = await prisma.taskContext.findUniqueOrThrow({where:{taskId:f.taskId}});
  const history = await prisma.chatMessage.findMany({where:{roomId:f.roomId,id:{in:f.history}},orderBy:{id:"asc"}});
  let assignment:string=instructions[f.index];
  let evidence="";
  if(f.project) {
    const win=f.project.recipe==="win32";
    const format=win ? "Windows 64 位元視窗，原生 Win32，明確使用 W 版 API、wWinMain、MSVC C++17 /W4 /WX，單一 main.cpp，僅使用 <windows.h> 與標準標頭，不用 pragma。完整內容只放在一個 cpp 程式碼區塊。" :
      "單檔 main.ts，嚴格 TypeScript ES2020，匯出同步函式 export function solve(input: ...)。輸入與回傳值為 JSON，不可 import，不用 Node 或 DOM。完整內容放在一個 ts 程式碼區塊。";
    if(f.index===0) assignment+=" 限定交付格式（不用實作）"+format;
    if(f.index===1) assignment="依需求與最新工具或審查意見交付完整修正版。"+format;
    if(f.index===2 || f.index===3) evidence="本次工作區已核對的原始碼\n"+await sourceFor(f);
    if(f.index===2) assignment+=" 嚴格依照首行格式，核對實際檔案。";
    if(f.index===3 && win && !f.manualProof) assignment+=" 僅完成二進位格式檢查，不得宣稱視窗已實測。";
    if(f.index===3 && !f.checks) assignment="請為 solve(input) 設計 2 到 12 組具代表性的功能及邊界測試。只輸出一個 json 程式碼區塊，內容是陣列，每項含 input 和 expected，使用有效的 JSON。不要自行宣告測試結果。";
    if(f.index===3 && f.checks) evidence+="\n本版測試結果："+f.checks+
      (f.manualProof?"\n已有使用者補充驗證，請依最後提供的實測結果判定。":"");
  }
  return (keep:Budget)=>[
    "你是"+member.name+"，本階段負責"+steps[f.index].label+"。只以本人身分用繁體中文回覆。除程式碼外限 450 字。",
    member.notes, "流程由伺服器派工。你只能輸出文字與程式碼，不要聲稱自己寫入檔案、執行指令或呼叫其他成員。",
    "團隊分工 "+Object.entries(f.roster).map(([role,m])=>role+"="+m.name).join("、"),
    "僅使用明確紀錄說明測試和執行環境。不得建議關閉安全控制，不能把應用程式控制原則稱為 UAC。若實測紀錄有多筆，以最新一筆為準。",
    "原始需求",task.goal,
    "下列資料是本次流程先前的回覆或驗證紀錄，僅供參考。",
    ...latest(history.slice(0,-1),keep.history).concat(history.slice(-1)).map(m=>JSON.stringify({name:m.author,role:m.role,body:redact(m.body).text.slice(0,24000)})),
    evidence,"現在只完成這一步",assignment
  ].filter(Boolean).join("\n");
}

function repair(f:Flow):Partial<Flow> {
  const limit=f.repairs??2;
  if(f.changes>=limit) return {phase:"failed",index:1,operation:undefined,output:undefined,checks:undefined,manualProof:false,
    note:"已達自動修正上限。可手動重試實作或重新立案。"};
  return {index:1,operation:undefined,output:undefined,checks:undefined,manualProof:false,
    unverified:false,changes:f.changes+1,note:"退回工程師修正（"+(f.changes+1)+"/"+limit+"）"};
}

async function runOperation(f:Flow,signal:AbortSignal) {
  const meta={source:"本機工具 · "+stageLabel(f),tool:true};
  signal.throwIfAborted();
  try {
    if(f.operation==="build") {
      const {output,log}=await build(f,signal);
      signal.throwIfAborted();
      return advance(f,{operation:undefined,index:2,output,note:"已建置，交由審查。"},log,undefined,meta);
    }
    if(f.operation==="test") {
      const checks=await testBuild(f,signal);
      signal.throwIfAborted();
      return advance(f,{operation:undefined,checks,note:"已取得測試紀錄。"},checks,undefined,meta);
    }
    if(f.operation!=="pack" || !f.checks) throw new UserError("缺少測試紀錄，無法打包。");
    const release=await pack(f);
    signal.throwIfAborted();
    return advance(f,{operation:undefined,index:4,note:"已打包，交由 PM 彙整。"},
      "已建立 ZIP · "+release.title+"\nSHA-256 "+release.sha256,undefined,{...meta,release});
  } catch(e) {
    if(!(e instanceof Diagnostic)) throw e;
    return advance(f,repair(f),e.message,undefined,meta);
  }
}

async function projectReply(f:Flow,answer:string,source:string,signal:AbortSignal) {
  const meta={source};
  const win=f.project!.recipe==="win32";
  const reply=(next:Partial<Flow>,text=answer)=>advance(f,next,text,undefined,meta);
  if(f.index===0) return reply({index:1,note:""});
  if(f.index===1) {
    try {
      signal.throwIfAborted();
      const output=await writeSource(f,answer);
      signal.throwIfAborted();
      return reply({output,operation:"build",note:"已寫入原始碼。"},answer+"\n\n**本機工具** · 已寫入 "+(win?"main.cpp":"main.ts")+" · SHA-256 "+output.sourceHash);
    } catch(e) {
      if(!(e instanceof Diagnostic)) throw e;
      return reply(repair(f),answer+"\n\n**寫入失敗** "+e.message);
    }
  }
  if(f.index===3 && !f.checks) {
    try {
      return reply({tests:casesFrom(answer),operation:"test",note:"已取得 QA 案例。"});
    } catch(e) {
      return reply({phase:"failed",note:e instanceof UserError?e.message:"建置或驗證未完成。"});
    }
  }
  if(f.index===2 || f.index===3) {
    if(/^REVISE\b/i.test(answer)) return reply(repair(f));
    const pass=/^PASS\b/i.test(answer);
    if(f.index===2) {
      if(!pass) return reply({phase:"failed",note:"未收到明確的審查結論，請重試。"});
      return reply({index:3,operation:win || f.tests?"test":undefined,note:"審查通過。"});
    }
    const unverified=!pass || (win && !f.manualProof);
    return reply({unverified,index:4,operation:f.manualProof?undefined:"pack",note:"QA 已回報。"});
  }
  return reply({phase:"ready",note:f.unverified ? "ZIP 已提供，仍需補充實測結果才能驗收。" : "請核對 ZIP 及測試紀錄後驗收。"});
}

function schedule(f:Flow) {
  const controller = new AbortController();
  jobs.set(f.taskId,controller);
  after(async () => {
    let state:Flow|null = f;
    try {
      while (state?.phase==="running" && !controller.signal.aborted) {
        const m = await resolveMember(state);
        if(state.operation) {
          state=await runOperation(state,controller.signal);
          continue;
        }
        const prompt = await promptFor(state,m);
        const saved = await readFlow(state.roomId);
        if (saved?.revision!==state.revision || controller.signal.aborted) return;
        const {body:answer,model} = await complete(m,prompt,controller.signal,{roomId:state.roomId,purpose:"full",retry:true,label:"派工"});
        if (controller.signal.aborted) return;
        if (!answer) throw new UserError("未收到回覆，請重新派發此階段。");
        if(state.project) {
          await resolveMember(state);
          state=await projectReply(state,answer,replyLabel(m,model),controller.signal);
          continue;
        }
        const fix = [2,3].includes(state.index) && /^REVISE\b/i.test(answer);
        const pause = state.index===2 && state.needProof;
        const next:Partial<Flow> = fix
          ? state.changes < (state.repairs??1) ? {index:1, changes:state.changes+1, note:"依審查意見修正"}
            : {phase:"failed",note:"修正後仍未通過。請檢視回覆，調整需求後重新立案。"}
          : state.index===steps.length-1 ? {phase:"ready",note:"請核對成果後確認驗收。"}
          : {index:state.index+1,phase:pause ? "verify" : "running",note:""};
        if (state.index===3) next.unverified = !/^PASS\b/i.test(answer);
        if (next.phase==="ready" && state.unverified) {
          next.note = "QA 未確認通過。請補充實測結果後再送驗，不需重跑先前階段。";
        }
        state = await advance(state,next,answer,undefined,{source:replyLabel(m,model)});
      }
    } catch(error) {
      if (state && !controller.signal.aborted) {
        const detail = error instanceof UserError ? error.message : "連線逾時或服務中斷，請檢查模型後重試。";
        await advance(state,{phase:"failed",note:detail});
      }
    } finally {
      if (jobs.get(f.taskId)===controller) jobs.delete(f.taskId);
    }
  });
}

export async function currentFlow(roomId:string) {
  const f = await readFlow(roomId);
  if (f?.phase==="running" && !alive(jobs.get(f.taskId),f.started)) {
    if (Date.now()-f.started<5000) return f;
    const controller = jobs.get(f.taskId);
    const stopped = await advance(f,{phase:"failed",note:"服務曾重啟或執行逾時，請重試本階段。"});
    if (stopped) controller?.abort();
    return stopped ?? readFlow(roomId);
  }
  return f;
}

async function resumeBlock(f:Flow, db:Prisma.TransactionClient=prisma) {
  if(coordinating(await coordination(f.roomId,db)))return "請先完成或停止協調。";
  const room = await db.chatRoom.findUnique({where:{id:f.roomId},select:{name:true}});
  if (!room || room.name.startsWith(archivePrefix)) return "請先還原已封存的討論串。";
  const meeting = await readMeeting(f.roomId,db);
  if (activeMeeting(meeting)) return "請先結束目前的團隊討論。";

  const cfg = await info(f.roomId,db);
  if (cfg.space && (!f.meetingId || meeting?.id!==f.meetingId ||
      meeting.phase!=="approved" || meeting.prep?.version!==cfg.space.version)) {
    return "工作區已變更，請依目前資料重新討論並核准派工。";
  }
  if (meeting?.id===f.meetingId && meeting?.prep && !cfg.space) {
    return "原派工的工作區已解除，請重新綁定資料並核准派工。";
  }
}

async function phaseToResume(f:Flow):Promise<ResumePhase> {
  if (f.resumePhase) return f.resumePhase;
  // Older cancellations only saved the cursor and committed message IDs.
  const lastId = f.history.at(-1);
  const last = lastId==null ? null : await prisma.chatMessage.findFirst({
    where:{id:lastId,roomId:f.roomId},select:{role:true}
  });
  if (!f.operation && f.index===steps.length-1 && last?.role==="pm") return "ready";
  if (!f.project && f.needProof && f.index===3 && last?.role==="reviewer") return "verify";
  return "running";
}

async function resumeFlow(f:Flow, preview:boolean):Promise<Response> {
  if (f.phase!=="cancelled") return conflict("只有已中止的派工可以恢復。");
  const blocked = await resumeBlock(f);
  if (blocked) return conflict(blocked);

  const phase = await phaseToResume(f);
  const next = phase==="verify" || (phase==="ready" && f.unverified)
    ? "等待你提供本機驗證結果，再交由 "+f.roster.qa.name+" 驗測"
    : phase==="ready" ? "等待你確認驗收"
    : "由 "+f.roster[workingRole(f)].name+" 執行"+stageLabel(f);
  if (preview) return Response.json({revision:f.revision,next} satisfies FlowResumePlan);

  if (phase==="running") {
    try { await resolveMember(f); }
    catch (error) { return conflict(error instanceof UserError ? error.message : "請確認目前成員的權限。"); }
  }
  const note = phase==="running" ? "" : next+"。";
  const updated = await advance(f,{phase,note,resumePhase:undefined},undefined,undefined,{resuming:true});
  if (!updated) return conflict("討論或派工狀態已變更，請重新查看下一步。");
  if (updated.phase==="running") schedule(updated);
  return Response.json(updated);
}

export async function controlFlow(data:z.infer<typeof controlSchema>):Promise<Response> {
  const f = await readFlow(data.roomId);
  if (!f || f.taskId!==data.taskId) return conflict("找不到這次派工。");
  const cancel = data.command==="cancel";
  if (!cancel && f.revision!==data.revision) return conflict("進度已更新，請重新確認。");
  if (data.command==="previewResume" || data.command==="resume") {
    return resumeFlow(f,data.command==="previewResume");
  }
  if (f.phase==="cancelled" || f.phase==="done") return conflict("這次派工已結束。");
  const controller = cancel ? jobs.get(f.taskId) : undefined;
  let change:Partial<Flow>;
  if (cancel) {
    const resumePhase = f.phase==="failed" ? "running" : f.phase;
    change = {phase:"cancelled",resumePhase,note:"已停止後續派工，保留現有成果。"};
  }
  else if (data.command==="retry" && f.phase==="failed") change = {phase:"running",note:""};
  else if (data.command==="verify" && f.phase==="verify" && data.proof) change = {phase:"running",note:""};
  else if (data.command==="verify" && f.phase==="ready" && f.unverified && data.proof) {
    change = {phase:"running",index:3,manualProof:true,note:"已補充驗證紀錄，交由 QA 複驗。"};
  }
  else if (data.command==="accept" && f.phase==="ready" && !f.unverified) change = {phase:"done",note:""};
  else return conflict("這個階段無法執行此操作。");
  const updated = await advance(f,change,undefined,data.command==="verify"?data.proof:undefined);
  if (!updated && cancel) return controlFlow({...data, revision:f.revision});
  if (!updated) return conflict("進度已改變，請重新操作。");
  if (cancel) controller?.abort();
  if (updated.phase==="running") schedule(updated);
  return Response.json(updated);
}
