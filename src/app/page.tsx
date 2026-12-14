"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, useWorkspace } from "@/components/workspace";
import { RichText } from "@/components/rich-text";
import {
  FolderOpen, Archive, ArrowRight, ArrowUp, Check, ChevronRight, CircleCheck, CircleDashed, ClipboardList,
  CodeXml, Copy, FileText, Hash, ListChecks, LoaderCircle, Menu,
  RotateCw, PanelRight, Paperclip, Pencil, Plus, ShieldCheck, Square,
  UserRoundPlus, Users, X
} from "lucide-react";
import { available, sourceLabel, type Member, type Message } from "@/lib/chat";
import { roleLabels as roles, stage } from "@/lib/ui-text";
import { BotFace, Trio } from "@/components/chat-bots";
import { MentionInput } from "@/components/mention-input";
import { attachText, routeDraft } from "@/lib/mentions";
import { MemoryDialog } from "@/components/memory-dialog";
import { SpaceDialog } from "@/components/space-dialog";
import { canRead } from "@/lib/space";
import { Decisions, MeetingBar, memberProgress, StartMeeting } from "@/components/meeting-panel";
import { activeMeeting, defaults, modes, preferences, decisionGoal, type Decision } from "@/lib/meeting";
import { StartFlow, FlowPanel } from "@/components/flow-panel";
import { flowLabel, workingRole, stageLabel, steps, type FlowResumePlan } from "@/lib/dispatch";

const prompts = [
  [FileText, "拆解專案需求", "請協助我釐清以下需求，拆成可指派的任務並列出驗收條件：", "pm"],
  [CodeXml, "規劃技術架構", "請為以下功能規劃技術架構、資料模型和實作步驟：", "engineer"],
  [ShieldCheck, "設計測試案例", "請根據以下需求設計測試案例，包含邊界條件與預期結果：", "qa"]
] as const;

function MessageRow({message: m, members, task, retry, pending}: {
  message: Message; members: Member[]; task?: () => void; retry: (a: Member) => void; pending: Member[];
}) {
  const [copied, setCopied] = useState(false);
  if(!m.agentId && m.source==="討論紀錄") return <div className="meeting-event"><b>系統紀錄</b>　{m.body}</div>;
  const targets = JSON.parse(m.targets) as {id: string; source: string}[];
  const mine=!m.agentId&&!m.role&&m.author==="我"&&!m.body.startsWith("本機驗證紀錄\n");
  return <article className={mine?"message mine":"message"}>
    {m.role ? <div className={"avatar "+m.role}><BotFace role={m.role} size={35}/></div> : <div className="avatar me">{m.body.startsWith("本機驗證紀錄\n")?"驗":"我"}</div>}
    <div>
      <div className="byline"><b>{!m.role && m.body.startsWith("本機驗證紀錄\n")?"外部驗證":m.author}</b>
        {m.role && <span className={"badge "+m.role}>{roles[m.role]}</span>}
        <small>{m.source}</small>
        <time>{new Date(m.createdAt).toLocaleTimeString("zh-TW", {hour:"2-digit", minute:"2-digit", hour12:false})}</time>
      </div>
      {!!targets.length && <div className="targets">{targets.map(t => <span key={t.id}>@{members.find(a => a.id === t.id)?.name ?? t.source} </span>)}</div>}
      {m.role && m.replyTo && <small className="chat-capability">{m.source?.startsWith("會中回答")?"單次回答 · 未變更討論進度":"一般對話 · 單輪回覆，未觸發派工或工具"}</small>}
      {m.role ? <RichText text={m.body}/> : <div className="human-text">{m.body}</div>}
      <div className="message-tools">
        <button onClick={async () => {await navigator.clipboard.writeText(m.body); setCopied(true); setTimeout(() => setCopied(false),1600);}}>
          {copied ? <Check size={14}/> : <Copy size={14}/>}{copied ? "已複製" : "複製"}</button>
        {task && <button onClick={task}><ClipboardList size={14}/>轉為任務</button>}
        {pending.map(a => <button key={a.id} title={"重試將此訊息和近期對話傳送至 "+sourceLabel(a)} onClick={() => retry(a)}>
          <RotateCw size={14}/>重試 {a.name} · {sourceLabel(a)}
        </button>)}
      </div>
    </div>
  </article>;
}

export default function Studio() {
  const {board,setBoard,loading,load,health,checking,error,setError,open,setNav,panel,setPanel,fold,setFold,
    busy,setBusy,draft,setDraft,choose}=useWorkspace();
  const {members, rooms, roomId, tasks, messages, flow}=board;
  const [starting,setStarting]=useState<"new"|"here"|Decision>();
  const [flowReveal, setFlowReveal] = useState(0);
  const [settings,configure]=useState(defaults);
  const [preferredMode,selectMode]=useState(defaults.mode);
  const [workspace,showSpace]=useState<"scope"|"reports"|"changes">();
  const space=board.workspace?.space;
  const [memoryOpen,showMemory]=useState(false);
  const localOnly=space?.local||board.workspace?.restricted||board.sharing?.mode==="local";
  const selectedOnly=board.sharing?.mode!=="full";
  const cloudNotice=selectedOnly?"只分享本次訊息和核准文字給 ":"分享對話及授權資料給 ";
  const [opening,showMeeting]=useState(false);
  const [pending,waitForMeeting]=useState(false);
  const decisionRef=useRef<HTMLDivElement>(null);
  const meeting=activeMeeting(board.meeting)?board.meeting:null;
  const approval=typeof starting==="object"?starting:undefined;
  const goal=approval&&meeting?decisionGoal(meeting,approval):undefined;
  const developing=!!flow && !["done","cancelled"].includes(flow.phase);
  const mode=developing?"chat":space&&preferredMode==="develop"?"team":preferredMode;
  useEffect(()=>{
    const saved=preferences();
    configure(saved); selectMode(saved.mode);showMemory(false);setStarting(undefined);showMeeting(false);showSpace(undefined);
  },[roomId]);
  const [partial,setPartial]=useState("");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), 12000);
    return () => clearTimeout(timer);
  }, [busy]);
  const input = useRef<HTMLTextAreaElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const ready = members.filter(m => available(m,health)&&(!localOnly||m.provider==="ollama")&&(!space||canRead(m)));
  const questionMembers=meeting?ready.filter(a=>meeting.participants.some(p=>
    p.id===a.id&&p.name===a.name&&p.source===sourceLabel(a)&&a.roles.includes(p.role))):ready;
  const {recipients, issue} = routeDraft(draft, members, questionMembers,meeting?.participants[0].id);
  const cloud = [...new Set(recipients.filter(a => a.provider !== "ollama").map(sourceLabel))];
  const hint = checking || loading ? "正在檢查模型連線…" : issue ||
    (recipients.map(a => a.name).join(" → ")+" 回覆 · "+
      (cloud.length ? cloudNotice+cloud.join("、") : "僅使用地端模型"));
  const questionHint=issue||("只問 "+recipients.map(a=>a.name).join("、")+" · 每人回答一次，不重讀、不改提案或投票"+
    (cloud.length?" · "+cloudNotice+cloud.join("、"):""));
  const archivedRoom = board.archives.find(r=>r.id===roomId);
  const room = archivedRoom ?? rooms.find(r=>r.id===roomId);
  const archived = !!archivedRoom;
  const canArchive = !meeting && !developing;
  const running = flow?.phase === "running";
  const visibleFlow = meeting ? null : flow;
  const canStartFlow = !archived && !checking && !loading && !busy && !running && !meeting;

  function revealFlow() {
    if (window.matchMedia("(max-width:1060px)").matches) setPanel(true);
    else setFold(false);
    setFlowReveal(count => count + 1);
  }
  const activeId = running && flow ? flow.roster[workingRole(flow)].id : undefined;
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  useEffect(() => {
    if (meeting?.phase==="decision" && decisionRef.current) decisionRef.current.scrollIntoView({block:"start"});
    else if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [messages.length, roomId, busy,meeting?.phase]);
  useEffect(() => {
    if ((!running && meeting?.phase!=="running") || loading) return;
    const timer = setInterval(() => load(roomId).catch(e=>setError(e.message)),2000);
    return () => clearInterval(timer);
  }, [running,roomId,loading,meeting?.phase]);
  useEffect(()=>{
    const box=feed.current;
    if(box&&partial&&box.scrollHeight-box.clientHeight-box.scrollTop<150)box.scrollTop=box.scrollHeight;
  },[partial]);
  async function launchMeeting(data:object) {
    await api("openMeeting",{roomId,...data});
    showMeeting(false);setDraft("");setError("");
    await load(roomId).catch(e=>setError(e.message));
  }
  async function controlMeeting(command:string,text?:string) {
    if(!meeting || pending) return;
    waitForMeeting(true);setError("");
    try {
      await api("meeting",{roomId,id:meeting.id,revision:meeting.revision,command,text});
      if(command==="supplement")setDraft("");
      if(command==="cancel") selectMode("chat");
    } catch(e) {setError((e as Error).message);}
    finally {await load(roomId).catch(e=>setError(e.message));waitForMeeting(false);}
  }
  async function begin(data: object) {
    const result = await api<{roomId:string}>("startFlow",data);
    setStarting(undefined); selectMode("chat");setError(""); setDraft("");
    window.history.replaceState(null,"","/?room="+result.roomId);
    await load(result.roomId);
  }
  async function control(command:string, proof?:string, revision=flow?.revision) {
    if (!flow) throw Error("找不到這次派工。");
    await api("controlFlow",{roomId,taskId:flow.taskId,revision,command,proof});
    await load(roomId);
  }
  async function previewResume() {
    if (!flow) throw Error("找不到這次派工。");
    return api<FlowResumePlan>("controlFlow",{
      roomId,taskId:flow.taskId,revision:flow.revision,command:"previewResume"
    });
  }
  useEffect(() => {
    if (input.current) {
      input.current.style.height = "auto";
      input.current.style.height = Math.min(190, input.current.scrollHeight) + "px";
    }
  }, [draft]);
  async function send(retry?: {message: Message; agent: Member}) {
    if (archived || running || request.current || checking || loading || pending || !roomId || (!retry && !draft.trim())) return;
    if (!meeting && !retry && mode!=="chat") {
      if(space&&mode==="develop")return setError("已綁定工作區。請先用團隊討論完成會前準備並核准方案。");
      if (developing) return setError("請先驗收或中止這次派工。");
      if(mode==="team") showMeeting(true);
      else setStarting("here");
      return;
    }
    if(!retry && !recipients.length) return;
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy("傳送中"); setError("");
    const failures: string[] = [];
    try {
      const message = retry?.message ?? await api<Message>("send", {roomId, meetingId:meeting?.id,body:draft,version:space?.version,
        targets:recipients.map(a => ({id:a.id, source:sourceLabel(a)}))}, ctrl.signal);
      if (!retry) {
        setDraft("");
        setBoard(b => b.messages.some(row=>row.id===message.id)?b:({...b, messages:[...b.messages,message]}));
      }
      for (const agent of retry ? [retry.agent] : recipients) {
        if (ctrl.signal.aborted) break;
        setBusy(agent.name+" · 等待模型回應");
        setPartial("");
        try {
          const reply = await api<Message>("reply", {roomId, messageId:message.id, agentId:agent.id}, ctrl.signal,
            agent.provider==="ollama"?event=>{
              if(ctrl.signal.aborted)return;
              setBusy(agent.name+" · "+({waiting:"等待模型回應",thinking:"思考中",writing:"生成回覆中"})[event.stage]);
              if(event.delta)setPartial(text=>text+event.delta);
            }:undefined);
          setBoard(b => b.messages.some(row=>row.id===reply.id)?b:({...b, messages:[...b.messages,reply]}));
        } catch(e) {
          if (!ctrl.signal.aborted) failures.push(agent.name+"："+(e as Error).message);
        } finally {setPartial("");}
      }
    } catch(e) {if (!ctrl.signal.aborted) failures.push((e as Error).message);}
    finally {
      if (request.current!==ctrl) return;
      await load(roomId).catch(e => failures.push(e.message));
      request.current = null;
      setBusy(""); setError(ctrl.signal.aborted?"已停止本次提問。未完成的回覆不會儲存。":failures.join(" · "));
    }
  }
  return <>
    <main className="discussion">
      <header className="topic">
        <button className="tool mobile" aria-label="開啟選單" onClick={() => setNav(true)}><Menu size={19}/></button>
        <Hash size={21}/><h1>{room?.name ?? (loading ? "載入中…" : "專案聊天室")}</h1>
        {archived ? <Link className="archive-back" href="/archives">返回封存管理</Link> : <>
          {room && <button className="tool archive-toggle" aria-label="封存討論串"
            title={!canArchive ? "請先結束討論或派工" : draft ? "請先處理未送出的草稿" : "封存討論串"}
            disabled={!canArchive || !!busy || loading || !!draft} onClick={()=>choose(room,"archive")}><Archive size={18}/></button>}
        </>}
        {visibleFlow ? <button className="start-flow flow-entry" onClick={revealFlow} aria-controls="dispatch-panel"
          aria-label={"查看自動派工 · " + flowLabel(visibleFlow)} title={flowLabel(visibleFlow)}>
          <span>自動派工</span><small>{flowLabel(visibleFlow)}</small>
        </button> : !archived && <button className="start-flow" disabled={!canStartFlow}
          onClick={()=>setStarting("new")}>自動派工</button>}
        <button className="tool" title="切換派工、成員與任務" aria-label="切換右側欄" onClick={() => window.innerWidth <= 1060 ? setPanel(!panel) : setFold(!fold)}><PanelRight size={20}/></button>
      </header>
      {!archived && roomId && <div className="space-strip">
        <button onClick={()=>showSpace("scope")} disabled={!!busy||loading}><FolderOpen size={16}/>專案工作區{space?" · "+space.files.length+" 份":" · 加入資料"}</button>
        {board.sharing&&<button onClick={()=>showMemory(true)} disabled={!!busy||loading}>成員記憶 · {localOnly?"僅地端":selectedOnly?board.sharing.rounds?"核准文字與討論":"核准文字":"完整分享"}</button>}
        <small>{space?"快照 "+space.version.slice(0,8)+" · "+(localOnly?"僅限 Ollama":selectedOnly?"雲端不直接讀取快照":"可分享給受邀成員")+" · 點工作區重新掃描":localOnly?"僅限 Ollama":"加入本機路徑，讓成員共同閱讀"}</small>
        {board.meeting?.prep && board.meeting.prep.version===space?.version&&<button onClick={()=>showSpace("reports")}>準備報告</button>}
        {(space?.files.some(f=>f.editable)||!!board.workspace?.changes.length)&&<button onClick={()=>showSpace("changes")}>修改紀錄</button>}
      </div>}
      {meeting && <MeetingBar m={meeting} space={space} reports={()=>showSpace("reports")} busy={pending} control={controlMeeting} review={()=>decisionRef.current?.scrollIntoView({block:"start"})}/>}
      <div className="feed" ref={feed}>
        {!messages.length && !loading && !archived && <section className="welcome">
          <Trio/>
          <h2>今天想開發什麼？</h2>
          <p>與 AI 團隊討論需求、規劃實作，一起完成專案。</p>
          <div className="suggestions">{prompts.map(([Icon,label,prompt,role]) =>
            <button key={label} onClick={() => {
              const agent = ready.find(a => a.roles.includes(role));
              setDraft(d => d ? d+"\n"+prompt : (agent ? "@"+agent.name+" " : "")+prompt);
              input.current?.focus();
            }}><span className={"icon "+role}><Icon size={18}/></span>{label}<ArrowRight size={16}/></button>
          )}</div>
        </section>}
        {messages.map(m => <MessageRow message={m} key={m.id} members={members}
          pending={m.agentId || busy || running || archived ? [] : questionMembers.filter(a => {
            const targets = JSON.parse(m.targets) as {id: string; source: string;meetingId?:string;version?:string}[];
            return targets.some(t => t.meetingId===meeting?.id && t.version===space?.version && t.id === a.id && t.source === sourceLabel(a))
              && !messages.some(reply => reply.replyTo === m.id && reply.agentId === a.id);
          })}
          retry={agent => send({message:m, agent})}
          task={archived || meeting ? undefined : () => open({kind:"task", body:m.body, owner:m.agentId ?? undefined})}/>)}
        {meeting?.phase==="decision" && <div ref={decisionRef}><Decisions key={meeting.id+":"+meeting.revision} m={meeting}
          control={controlMeeting} approve={setStarting} busy={pending||!!busy||!!draft.trim()}/></div>}
        {board.meeting?.phase==="approved" && <details className="decision-record">
          <summary>查看已核准的方案與表決紀錄</summary>
          <Decisions readOnly m={board.meeting} control={controlMeeting} approve={setStarting} busy/>
        </details>}
        {busy && <div className="thinking"><LoaderCircle size={17}/><div>
          <span role="status">{busy}…{slow&&busy.endsWith("等待模型回應")&&" 載入模型或排隊可能需要幾分鐘。"}</span>
          {partial&&<div className="human-text stream-preview">{partial}</div>}
        </div></div>}
      </div>
      <div className="entry">
        {error && <div role="alert">{error}<button onClick={() => setError("")}><X size={16}/></button></div>}
        {archived ? <div className="archived">已封存 · 舊討論僅供查閱</div> : <>
        {!loading && !roomId ? <button className="primary" onClick={() => open({kind:"room"})}>新增討論串</button> :
        <div className="composer">
          <MentionInput input={input} value={draft} setValue={setDraft} ready={questionMembers}
            placeholder={meeting?"用 @ 點名提問，未點名則問主持人。要更新需求請按「補充需求」。":mode==="team"?"提出想討論的問題、目標或限制…":mode==="develop"?"輸入開發需求與驗收條件…":undefined}
            readOnly={pending || busy === "傳送中"} send={() => send()}/>
          <div className="tools">
            <input type="file" hidden ref={file} onChange={async e => {
              const f = e.target.files?.[0]; e.target.value = "";
              if (!f) return;
              if (f.size > 64000) return setError("請選擇較小的文字檔。");
              const contents = await f.text();
              const next = attachText(draft, f.name, contents);
              if (next.includes("\0") || next.length > 16000) return setError("僅支援文字檔，訊息上限為 16,000 字。");
              setDraft(next);
            }}/>
            <button className="tool" title="加入文字或程式碼檔案" onClick={() => file.current?.click()}><Paperclip size={18}/></button>
            {meeting?<button className="mode-select" disabled={!!busy||pending||loading||!draft.trim()}
              title="把輸入內容交給全體成員，重新釐清與提案"
              onClick={()=>{
                if(confirm("將這段文字當作全隊的新需求？"+(space?"沿用已讀筆記並更新報告。":"")+"原提案與投票將失效。若只想問問題，請取消後按 Enter。"))
                  void controlMeeting("supplement",draft);
              }}>補充需求</button>:<select className="mode-select" aria-label="工作模式" disabled={!!busy||running}
              value={mode} onChange={e=>selectMode(e.target.value as typeof mode)}>
              {Object.entries(modes).map(([key,label])=><option key={key} value={key} disabled={developing&&key!=="chat"||!!space&&key==="develop"}>{label}</option>)}
            </select>}
            {busy ? <button className="send" title="停止" onClick={() => request.current?.abort()}><Square size={15} fill="currentColor"/></button> :
              <button className="send" title={meeting?"送出提問":"傳送訊息"} disabled={running || pending || !draft.trim() || ((meeting || mode==="chat") && !recipients.length) || checking || loading} onClick={() => send()}>{meeting&&"提問"}<ArrowUp size={20} strokeWidth={2.5}/></button>}
          </div>
        </div>}
        <div className="hint"><div className={(meeting || mode==="chat") && issue && !checking ? "routing-error" : ""} aria-live="polite">
          {running ? "自動派工進行中，暫停一般訊息" : meeting ? questionHint :
            mode==="team"?space?"全員讀完快照並就緒後開始討論。":"送出後選擇成員，核准前只討論。":mode==="develop"?"送出後確認需求、分工及工具權限。":hint}</div>
          <span>Enter {meeting?"提問":"傳送"}　Shift + Enter 換行</span>
        </div></>}
      </div>
    </main>
    <aside className="people" aria-label="派工、成員與任務">
      {visibleFlow && <FlowPanel key={visibleFlow.taskId} flow={visibleFlow} download={board.download}
        control={control} reveal={flowReveal} start={!archived ? ()=>setStarting("new") : undefined}
        previewResume={archived ? undefined : previewResume} canStart={canStartFlow}/>}
      <header><Users size={18}/><h2>團隊成員</h2><em>{members.length}</em>
        <button title="新增成員" className="tool" onClick={() => open({kind:"member"})}><UserRoundPlus size={18}/></button>
      </header>
      <section className="members">
        {members.map(m => <button className="person" key={m.id} title={"編輯 "+m.name} onClick={() => open({kind:"member",agent:m})}>
          <div className={"avatar "+m.roles[0]}><BotFace role={m.roles[0]} size={34}/><i className={available(m,health) ? "online":""}/></div>
          <div><div className="byline"><b>{m.name}</b><span className={"badge "+m.roles[0]}>{roles[m.roles[0]]}</span></div>
            {meeting && <small className={meeting.phase==="running"&&(meeting.stage==="prepare"?meeting.participants.some((p,i)=>p.id===m.id&&meeting.prep?.readers[i].active):meeting.participants[meeting.cursor].id===m.id)?"working":""}>{memberProgress(meeting,m.id,space)}</small>}
            {running && flow && <small className={activeId===m.id ? "working":""}>
              {activeId===m.id ? "● "+stageLabel(flow)+"中" :
                steps.slice(flow.index+1).some(s=>flow.roster[s.role].id===m.id) ? "等待交接" :
                steps.some(s=>flow.roster[s.role].id===m.id) ? "已回報" : ""}
            </small>}
            <small>{sourceLabel(m)}{!checking && !available(m,health) ? " · 未連線" : ""}</small>
          </div><Pencil size={14}/>
        </button>)}
        <button className="add" onClick={() => open({kind:"member"})}><Plus size={16}/>新增成員</button>
      </section>
      <header><ListChecks size={19}/><h2>討論任務</h2><em>{tasks.length}</em>
        <button title="建立任務" className="tool" disabled={!roomId || archived || !!meeting} onClick={() => open({kind:"task"})}><Plus size={18}/></button>
      </header>
      {!tasks.length && <div className="empty"><ClipboardList size={30} strokeWidth={1.45}/><b>還沒有任務</b><small>可將討論訊息轉為任務，<br/>指派給團隊成員。</small></div>}
      {tasks.map(t => <Link className="task-link" key={t.id} href={"/tasks/"+t.id}>
        {t.status === "done" ? <CircleCheck size={17}/> : <CircleDashed size={17}/>}
        <div>{t.title}<small>{flow?.taskId===t.id ? flowLabel(flow) : (members.find(a => a.id === t.currentOwnerAgentId)?.name ?? "未指派")+" · "+stage(t.status)}</small></div><ChevronRight size={14}/>
      </Link>)}
    </aside>
    {memoryOpen&&board.sharing&&<MemoryDialog key={roomId} close={()=>showMemory(false)} sync={id=>controlMeeting("replaceModel",id)}/>}
    {workspace&&<SpaceDialog initial={workspace} control={controlMeeting} close={()=>showSpace(undefined)} busy={pending}/>}
    {opening && <StartMeeting space={space} topic={draft} ready={ready} settings={settings} start={launchMeeting} close={()=>showMeeting(false)}/>}
    {starting && (!approval || goal) && <StartFlow cloudAllowed={starting!=="new"&&!localOnly&&!selectedOnly} ready={ready} draft={goal??draft} start={begin} close={()=>setStarting(undefined)}
      roomId={starting==="new"?undefined:roomId} title={approval?meeting?.plans[approval.primary].title:undefined}
      decision={approval} host={approval?meeting?.participants[0].id:undefined} repairs={meeting?.settings.repairs??settings.repairs}/>}
  </>;
}
