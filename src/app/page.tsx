"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, useWorkspace } from "@/components/workspace";
import { RoomConfirmation } from "@/components/archive-manager";
import { RichText } from "@/components/rich-text";
import {
  Archive, ArrowRight, ArrowUp, Check, ChevronRight, CircleCheck, CircleDashed, ClipboardList,
  CodeXml, Copy, FileText, Hash, ListChecks, LoaderCircle, Menu,
  RotateCw, PanelRight, Paperclip, Pencil, Plus, ShieldCheck, Square,
  UserRoundPlus, Users, X
} from "lucide-react";
import { available, sourceLabel, type Member, type Message } from "@/lib/chat";
import { roleLabels as roles, stage } from "@/lib/ui-text";
import { BotFace, Trio } from "@/components/chat-bots";
import { MentionInput } from "@/components/mention-input";
import { attachText, routeDraft } from "@/lib/mentions";
import { StartFlow, FlowPanel } from "@/components/flow-panel";
import { flowLabel, workingRole, stageLabel, steps } from "@/lib/dispatch";

const prompts = [
  [FileText, "拆解專案需求", "請協助我釐清以下需求，拆成可指派的任務並列出驗收條件：", "pm"],
  [CodeXml, "規劃技術架構", "請為以下功能規劃技術架構、資料模型和實作步驟：", "engineer"],
  [ShieldCheck, "設計測試案例", "請根據以下需求設計測試案例，包含邊界條件與預期結果：", "qa"]
] as const;

function MessageRow({message: m, members, task, retry, pending}: {
  message: Message; members: Member[]; task?: () => void; retry: (a: Member) => void; pending: Member[];
}) {
  const [copied, setCopied] = useState(false);
  const targets = JSON.parse(m.targets) as {id: string; source: string}[];
  return <article className="message">
    {m.role ? <div className={"avatar "+m.role}><BotFace role={m.role} size={35}/></div> : <div className="avatar me">{m.body.startsWith("本機驗證紀錄\n")?"驗":"我"}</div>}
    <div>
      <div className="byline"><b>{!m.role && m.body.startsWith("本機驗證紀錄\n")?"外部驗證":m.author}</b>
        {m.role && <span className={"badge "+m.role}>{roles[m.role]}</span>}
        <small>{m.source}</small>
        <time>{new Date(m.createdAt).toLocaleTimeString("zh-TW", {hour:"2-digit", minute:"2-digit", hour12:false})}</time>
      </div>
      {!!targets.length && <div className="targets">{targets.map(t => <span key={t.id}>@{members.find(a => a.id === t.id)?.name ?? t.source} </span>)}</div>}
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
    busy,setBusy,draft,setDraft,manageRoom}=useWorkspace();
  const {members, rooms, roomId, tasks, messages, flow}=board;
  const [archiving,setArchiving]=useState(false);
  const [starting,setStarting]=useState(false);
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
  const ready = members.filter(m => available(m,health));
  const {recipients, issue} = routeDraft(draft, members, ready);
  const cloud = [...new Set(recipients.filter(a => a.provider !== "ollama").map(sourceLabel))];
  const hint = checking || loading ? "正在檢查模型連線…" : issue ||
    (recipients.map(a => a.name).join(" → ")+" 回覆 · "+
      (cloud.length ? "將分享近期對話與任務至 "+cloud.join("、") : "僅使用地端模型"));
  const archivedRoom = board.archives.find(r=>r.id===roomId);
  const room = archivedRoom ?? rooms.find(r=>r.id===roomId);
  const archived = !!archivedRoom;
  const canArchive = !flow || ["done","cancelled"].includes(flow.phase);
  const running = flow?.phase === "running";
  const activeId = running && flow ? flow.roster[workingRole(flow)].id : undefined;
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [messages.length, roomId, busy]);
  useEffect(() => {
    if (!running || loading) return;
    const timer = setInterval(() => load(roomId).catch(e=>setError(e.message)),2000);
    return () => clearInterval(timer);
  }, [running,roomId,loading]);
  async function begin(data: object) {
    const result = await api<{roomId:string}>("startFlow",data);
    setStarting(false); setError(""); setDraft("");
    window.history.replaceState(null,"","/?room="+result.roomId);
    await load(result.roomId);
  }
  async function control(command:string, proof?:string) {
    if (!flow) return;
    setError("");
    try {
      await api("controlFlow",{roomId,taskId:flow.taskId,revision:flow.revision,command,proof});
    } catch(e) {setError((e as Error).message);}
    await load(roomId).catch(e=>setError(e.message));
  }
  useEffect(() => {
    if (input.current) {
      input.current.style.height = "auto";
      input.current.style.height = Math.min(190, input.current.scrollHeight) + "px";
    }
  }, [draft]);
  async function send(retry?: {message: Message; agent: Member}) {
    if (archived || running || request.current || checking || loading || !roomId || (!retry && (!draft.trim() || !recipients.length))) return;
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy("傳送中"); setError("");
    const failures: string[] = [];
    try {
      const message = retry?.message ?? await api<Message>("send", {roomId, body:draft,
        targets:recipients.map(a => ({id:a.id, source:sourceLabel(a)}))}, ctrl.signal);
      if (!retry) {
        setDraft("");
        setBoard(b => ({...b, messages:[...b.messages,message]}));
      }
      for (const agent of retry ? [retry.agent] : recipients) {
        if (ctrl.signal.aborted) break;
        setBusy(agent.name+" 正在思考");
        try {
          const reply = await api<Message>("reply", {roomId, messageId:message.id, agentId:agent.id}, ctrl.signal);
          setBoard(b => ({...b, messages:[...b.messages,reply]}));
        } catch(e) {
          if (!ctrl.signal.aborted) failures.push(agent.name+"："+(e as Error).message);
        }
      }
    } catch(e) {if (!ctrl.signal.aborted) failures.push((e as Error).message);}
    finally {
      if (request.current!==ctrl) return;
      await load(roomId).catch(e => failures.push(e.message));
      request.current = null;
      setBusy(""); setError(failures.join(" · "));
    }
  }
  return <>
    <main className="discussion">
      <header className="topic">
        <button className="tool mobile" aria-label="開啟選單" onClick={() => setNav(true)}><Menu size={19}/></button>
        <Hash size={21}/><h1>{room?.name ?? (loading ? "載入中…" : "專案聊天室")}</h1>
        {archived ? <Link className="archive-back" href="/archives">返回封存管理</Link> : <>
          {room && <button className="tool archive-toggle" aria-label="封存討論串"
            title={!canArchive ? "請先驗收或中止派工" : draft ? "請先處理未送出的草稿" : "封存討論串"}
            disabled={!canArchive || !!busy || loading || !!draft} onClick={()=>setArchiving(true)}><Archive size={18}/></button>}
          <button className="start-flow" disabled={checking || loading || !!busy || running} onClick={()=>setStarting(true)}>自動派工</button>
        </>}
        <button className="tool" title="切換成員與任務" onClick={() => window.innerWidth <= 1060 ? setPanel(!panel) : setFold(!fold)}><PanelRight size={20}/></button>
      </header>
      {flow && <FlowPanel key={flow.taskId} flow={flow} download={board.download} control={control}/>}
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
          pending={m.agentId || busy || running || archived ? [] : ready.filter(a => {
            const targets = JSON.parse(m.targets) as {id: string; source: string}[];
            return targets.some(t => t.id === a.id && t.source === sourceLabel(a))
              && !messages.some(reply => reply.replyTo === m.id && reply.agentId === a.id);
          })}
          retry={agent => send({message:m, agent})}
          task={archived ? undefined : () => open({kind:"task", body:m.body, owner:m.agentId ?? undefined})}/>)}
        {busy && <div className="thinking"><LoaderCircle size={17}/>{busy}…{slow && " 首次載入模型可能需要幾分鐘。"}</div>}
      </div>
      <div className="entry">
        {error && <div role="alert">{error}<button onClick={() => setError("")}><X size={16}/></button></div>}
        {archived ? <div className="archived">已封存 · 舊討論僅供查閱</div> : <>
        {!loading && !roomId ? <button className="primary" onClick={() => open({kind:"room"})}>新增討論串</button> :
        <div className="composer">
          <MentionInput input={input} value={draft} setValue={setDraft} ready={ready}
            readOnly={busy === "傳送中"} send={() => send()}/>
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
            {busy ? <button className="send" title="停止" onClick={() => request.current?.abort()}><Square size={15} fill="currentColor"/></button> :
              <button className="send" title="傳送訊息" disabled={running || !draft.trim() || !recipients.length || checking || loading} onClick={() => send()}><ArrowUp size={20} strokeWidth={2.5}/></button>}
          </div>
        </div>}
        <div className="hint"><div className={issue && !checking ? "routing-error" : ""} aria-live="polite">{running ? "自動派工進行中，暫停一般訊息" : hint}</div>
          <span>Enter 傳送　Shift + Enter 換行</span>
        </div></>}
      </div>
    </main>
    <aside className="people">
      <header><Users size={18}/><h2>團隊成員</h2><em>{members.length}</em>
        <button title="新增成員" className="tool" onClick={() => open({kind:"member"})}><UserRoundPlus size={18}/></button>
      </header>
      <section className="members">
        {members.map(m => <button className="person" key={m.id} title={"編輯 "+m.name} onClick={() => open({kind:"member",agent:m})}>
          <div className={"avatar "+m.roles[0]}><BotFace role={m.roles[0]} size={34}/><i className={available(m,health) ? "online":""}/></div>
          <div><div className="byline"><b>{m.name}</b><span className={"badge "+m.roles[0]}>{roles[m.roles[0]]}</span></div>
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
        <button title="建立任務" className="tool" disabled={!roomId || archived} onClick={() => open({kind:"task"})}><Plus size={18}/></button>
      </header>
      {!tasks.length && <div className="empty"><ClipboardList size={30} strokeWidth={1.45}/><b>還沒有任務</b><small>可將討論訊息轉為任務，<br/>指派給團隊成員。</small></div>}
      {tasks.map(t => <Link className="task-link" key={t.id} href={"/tasks/"+t.id}>
        {t.status === "done" ? <CircleCheck size={17}/> : <CircleDashed size={17}/>}
        <div>{t.title}<small>{flow?.taskId===t.id ? flowLabel(flow) : (members.find(a => a.id === t.currentOwnerAgentId)?.name ?? "未指派")+" · "+stage(t.status)}</small></div><ChevronRight size={14}/>
      </Link>)}
    </aside>
    {archiving && room && <RoomConfirmation room={room} close={()=>setArchiving(false)} apply={manageRoom}/>}
    {starting && <StartFlow ready={ready} draft={draft} start={begin} close={()=>setStarting(false)}/>}
  </>;
}
