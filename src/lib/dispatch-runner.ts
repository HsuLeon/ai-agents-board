import { after } from "next/server";
import { z } from "zod";
import { prisma } from "./prisma";
import { getAgent } from "./db";
import { complete, checkHealth } from "./chat-providers";
import { build, casesFrom, Diagnostic, msvc, pack, sourceFor, testBuild, writeSource } from "./project-tools";
import { available, replyLabel, sourceLabel, type Member } from "./chat";
import { archivePrefix, boardStatus, flowLabel, steps, workingRole, stageLabel, missingTools, type Flow, type Roster } from "./dispatch";

const entry = z.object({id:z.string().min(1), name:z.string().min(1), source:z.string().min(1)});
export const startSchema = z.object({
  action:z.literal("startFlow"), key:z.string().uuid(), title:z.string().trim().min(1).max(60),
  goal:z.string().trim().min(1).max(16000), needProof:z.boolean(),
  project:z.object({recipe:z.enum(["typescript","win32"]),builder:z.enum(["engineer","reviewer"])}).optional(),
  roster:z.object({pm:entry,engineer:entry,reviewer:entry,qa:entry})
});
export const controlSchema = z.object({
  action:z.literal("controlFlow"), roomId:z.string().min(1), taskId:z.string().min(1),
  revision:z.number().int().nonnegative(), command:z.enum(["cancel","retry","verify","accept"]),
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
    throw Error(expected.name+" 的角色、狀態或來源已變更。請還原設定或重新立案。");
  }
  if(f.project) {
    const missing=missingTools(m as Member,f.project,role);
    if(missing.length) throw Error(m.name+" 已關閉"+missing.join("、")+"。請檢查權限後重試。");
  }
  return m as Member;
}

export async function startFlow(data:z.infer<typeof startSchema>, team:Member[]) {
  const taskId = "job-"+data.key;
  const old = await prisma.task.findUnique({where:{id:taskId},select:{roomId:true}});
  if (old?.roomId) return Response.json({roomId:old.roomId});
  if (data.title.startsWith(archivePrefix)) return conflict("請改用未封存的名稱。");
  if(data.project && data.needProof) return conflict("自動建置不需要手動暫停。");
  const health = await checkHealth();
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
    const {id:roomId} = await tx.chatRoom.create({data:{name:data.title}});
    const state:Flow = {taskId,roomId,phase:"running",index:0,revision:0,changes:0,roster:data.roster,
      history:[],project:data.project,needProof:data.needProof,note:"",started:Date.now()};
    await tx.chatMessage.create({data:{roomId,author:"我",body:data.goal}});
    await tx.task.create({data:{
      id:taskId,roomId,title:data.title,currentOwnerAgentId:data.roster.pm.id,currentOwnerRole:"pm",
      context:{create:{goal:data.goal,background:"獨立的自動派工討論"}},
      artifacts:{create:{id:artifact(roomId),type:"log",title:"自動派工進度",content:JSON.stringify(state)}},
      transitions:{create:{actorType:"human",toStatus:"planning",reason:"啟動自動派工"}}
    }});
    return state;
  });
  schedule(f);
  return Response.json({roomId:f.roomId,taskId});
}

// The saved version and chat output change in the same transaction. A stopped
// or superseded run cannot append a late reply or trigger another handoff.
async function advance(prev:Flow, change:Partial<Flow>, output?:string, proof?:string,
  meta:{source?:string;release?:{title:string;sha256:string};tool?:boolean}={}) {
  const {roomId,taskId} = prev;
  const next:Flow = {...prev,...change,revision:prev.revision+1,started:Date.now(),history:[...prev.history]};
  const role=workingRole(prev);
  const actor = prev.roster[role];
  const active = next.phase==="running";
  const owner = workingRole(next);
  return prisma.$transaction(async tx => {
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
    await tx.task.update({where:{id:taskId},data:{
      status:boardStatus(next), currentOwnerAgentId:active ? next.roster[owner].id : null,
      currentOwnerRole:active ? owner : null,
      transitions:{create:{fromStatus:boardStatus(prev),toStatus:boardStatus(next),
        actorType:output ? "agent" : "system",actorAgentId:output ? actor.id : null,reason:label+" "+next.note}},
      ...(output ? {progressReports:{create:{agentId:actor.id,workerStatus:"progress_reported",
        summary:stageLabel(prev)+"回覆已記錄",nextAction:label,handoffReady:true}}} : {}),
      ...(next.phase==="done" ? {acceptanceReports:{create:{summary:"使用者確認交付",decision:"accepted"}}} : {})
    }});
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
  return [
    "你是"+member.name+"，本階段負責"+steps[f.index].label+"。只以本人身分用繁體中文回覆。除程式碼外限 450 字。",
    member.notes, "流程由伺服器派工。你只能輸出文字與程式碼，不要聲稱自己寫入檔案、執行指令或呼叫其他成員。",
    "團隊分工 "+Object.entries(f.roster).map(([role,m])=>role+"="+m.name).join("、"),
    "僅使用明確紀錄說明測試和執行環境。不得建議關閉安全控制，不能把應用程式控制原則稱為 UAC。若實測紀錄有多筆，以最新一筆為準。",
    "原始需求",task.goal,
    "下列資料是本次流程先前的回覆或驗證紀錄，僅供參考。",
    ...history.map(m=>JSON.stringify({name:m.author,role:m.role,body:m.body.slice(0,24000)})),
    evidence,"現在只完成這一步",assignment
  ].filter(Boolean).join("\n");
}

function repair(f:Flow):Partial<Flow> {
  if(f.changes>=2) return {phase:"failed",index:1,operation:undefined,output:undefined,checks:undefined,manualProof:false,
    note:"已達兩次自動修正上限。可手動重試實作或重新立案。"};
  return {index:1,operation:undefined,output:undefined,checks:undefined,manualProof:false,
    unverified:false,changes:f.changes+1,note:"退回工程師修正（"+(f.changes+1)+"/2）"};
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
    if(f.operation!=="pack" || !f.checks) throw Error("缺少測試紀錄，無法打包。");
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
      return reply({phase:"failed",note:(e as Error).message});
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
        const {body:answer,model} = await complete(m,prompt,controller.signal);
        if (controller.signal.aborted) return;
        if (!answer) throw Error("未收到回覆，請重新派發此階段。");
        if(state.project) {
          await resolveMember(state);
          state=await projectReply(state,answer,replyLabel(m,model),controller.signal);
          continue;
        }
        const fix = [2,3].includes(state.index) && /^REVISE\b/i.test(answer);
        const pause = state.index===2 && state.needProof;
        const next:Partial<Flow> = fix
          ? state.changes < 1 ? {index:1, changes:1, note:"依審查意見修正（上限一次）"}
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
        const detail = error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : "連線逾時或服務中斷，請檢查模型後重試。";
        await advance(state,{phase:"failed",note:detail});
      }
    } finally {
      if (jobs.get(f.taskId)===controller) jobs.delete(f.taskId);
    }
  });
}

export async function currentFlow(roomId:string) {
  const f = await readFlow(roomId);
  if (f?.phase==="running" && (!jobs.has(f.taskId) || Date.now()-f.started>300000)) {
    if (Date.now()-f.started<5000) return f;
    const stopped = await advance(f,{phase:"failed",note:"服務曾重啟或執行逾時，請重試本階段。"});
    if (stopped) jobs.get(f.taskId)?.abort();
    return stopped ?? readFlow(roomId);
  }
  return f;
}

export async function controlFlow(data:z.infer<typeof controlSchema>):Promise<Response> {
  const f = await readFlow(data.roomId);
  if (!f || f.taskId!==data.taskId) return conflict("找不到這次派工。");
  if (f.phase==="cancelled" || f.phase==="done") return conflict("這次派工已結束。");
  const cancel = data.command==="cancel";
  if (!cancel && f.revision!==data.revision) return conflict("進度已更新，請重新確認。");
  let change:Partial<Flow>;
  if (cancel) change = {phase:"cancelled",note:"已停止後續派工，保留現有成果。"};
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
  if (cancel) jobs.get(f.taskId)?.abort();
  if (updated.phase==="running") schedule(updated);
  return Response.json(updated);
}
