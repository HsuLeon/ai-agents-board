"use client";

import {clarificationReplies} from "@/lib/clarification";
import {ModelPanel} from "@/components/model-panel";
import {InquiryPanel} from "@/components/inquiry-panel";
import { CoordinationBar, CoordinationPanel } from "@/components/coordination-panel";
import { Modal } from "@/components/chat-dialogs";
import { suggestedHost, isActive, isCoordinationCommand, requestLabel, type CoordinationActivity, type QuestionTarget } from "@/lib/coordination";
import { Fragment, useEffect, useRef, useState } from "react";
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
import { Decisions, MeetingBar, MemberStatus, StartMeeting } from "@/components/meeting-panel";
import { activeMeeting, defaults, modes, preferences, decisionGoal, type Decision } from "@/lib/meeting";
import { StartFlow, FlowPanel } from "@/components/flow-panel";
import { flowLabel, workingRole, stageLabel, steps, type FlowResumePlan } from "@/lib/dispatch";

const prompts = [
  [FileText, "拆解專案需求", "請協助我釐清以下需求，拆成可指派的任務並列出驗收條件：", "pm"],
  [CodeXml, "規劃技術架構", "請為以下功能規劃技術架構、資料模型和實作步驟：", "engineer"],
  [ShieldCheck, "設計測試案例", "請根據以下需求設計測試案例，包含邊界條件與預期結果：", "qa"]
] as const;

function ReplyHistory({message}:{message:Message}) {
  const events=message.replyLog;
  if(!events?.length){
    return message.source===requestLabel
      ? <div className="reply-history">舊版協調 · 啟動方式未記錄</div>
      : null;
  }
  const first=events[0];
  const recent=events[events.length-1];
  const summary=[first.label];
  if(events.length>2)summary.push(events[events.length-2].label);
  if(events.length>1)summary.push(recent.label);
  return <details className="reply-history">
    <summary>{message.source==="單人唯讀調查"?"查證過程":"判斷紀錄"} · {summary.join(" → ")}</summary>
    <ol>{events.map((event,index)=>
      <li key={index}>
        {event.at&&<time dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleString("zh-TW",{hour12:false})}</time>}
        <strong>{event.label}</strong>
        {event.model&&<div>{event.model}</div>}
        {event.detail&&<div>{event.detail}</div>}
      </li>
    )}</ol>
  </details>;
}

function MessageRow({message: m, members, task, retry, pending, edit,hasItems}: {
  hasItems:boolean;
  edit?:()=>void;
  message: Message; members: Member[]; task?: () => void; retry: (a: Member, single?:boolean) => void; pending: Member[];
}) {
  const [copied, setCopied] = useState(false);
  if(!m.agentId && m.source==="討論紀錄") return <div className="meeting-event"><b>系統紀錄</b>　{m.body}</div>;
  const targets = JSON.parse(m.targets) as QuestionTarget[];
  const choice=suggestedHost(m.targets);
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
      {m.role && m.replyTo && !m.source?.startsWith("協調報告") && <small className="chat-capability">{m.source?.startsWith("唯讀調查")?"單人唯讀調查 · 詳見調查紀錄":m.source?.startsWith("會中回答")?"單次回答 · 未變更討論進度":"一般對話 · 單輪回覆，未觸發派工或工具"}</small>}
      {m.role ? <RichText text={hasItems?m.body.replace(/### 待核准的派工草案[\s\S]*?\n\n(?=\*\*理由\*\*)/,""):m.body}/> : <div className="human-text">{m.body}</div>}
      {mine&&targets[0]?.replaces&&<small>更正第 {targets[0].replaces} 則</small>}
      {mine&&<ReplyHistory message={m}/>}
      <div className="message-tools">
        <button onClick={async () => {await navigator.clipboard.writeText(m.body); setCopied(true); setTimeout(() => setCopied(false),1600);}}>
          {copied ? <Check size={14}/> : <Copy size={14}/>}{copied ? "已複製" : "複製"}</button>
        {mine&&edit&&pending.length===targets.length&&pending.length>0&&!choice&&
          <button onClick={edit}><Pencil size={14}/>修改並重送</button>}
        {task && <button onClick={task}><ClipboardList size={14}/>轉為任務</button>}
        {pending.map(a => <button key={a.id} title={choice?"重新開啟選項，不會再次呼叫模型":"重試將此訊息和近期對話傳送至 "+sourceLabel(a)} onClick={() => retry(a)}>
          <RotateCw size={14}/>{choice?"選擇回覆方式":"重試"} {a.name} · {sourceLabel(a)}
        </button>)}
        {pending.length===1&&targets[0]?.auto&&!choice&&<button onClick={()=>retry(pending[0],true)}>
          僅詢問 {pending[0].name}
        </button>}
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
  const autonomous=!!board.project?.investigate;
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
  const [searchScope,setSearchScope]=useState("");
  const [editing,setEditing]=useState<number>();
  const [taskChoice,setTaskChoice]=useState<boolean>();
  const taskDraft=taskChoice??/派工草案|任務清單|分工清單|工作清單|逐項核准/.test(draft);
  useEffect(()=>{setEditing(undefined);setTaskChoice(undefined);},[roomId]);
  const modeKey="board.replyMode."+roomId;
  const [selection,setSelection]=useState({key:"",value:"auto"});
  const replyMode=selection.key===modeKey ? selection.value : "auto";
  useEffect(()=>{
    if(!roomId)return;
    const saved=localStorage.getItem(modeKey);
    setSelection({key:modeKey,value:saved==="single"?"single":"auto"});
  },[modeKey,roomId]);
  function setReplyMode(value:string){
    setSelection({key:modeKey,value});
    localStorage.setItem(modeKey,value==="single"?"single":"auto");
  }
  const [choiceId,chooseReply]=useState<number>();
  const [inspect,setInspect]=useState(false);
  const question=messages.find(m=>m.id===choiceId);
  const choice=question&&suggestedHost(question.targets);
  const advisor=choice&&questionMembers.find(m=>m.id===choice.id&&sourceLabel(m)===choice.source);
  useEffect(()=>{chooseReply(undefined);},[roomId]);
  useEffect(()=>{setInspect(autonomous&&advisor?.provider==="ollama");},[choiceId,autonomous,advisor?.provider]);
  const coord=board.coordination;
  const [activity,setActivity]=useState<CoordinationActivity>();
  const activeCoord=isActive(coord);
  const replies=meeting?.phase==="question"&&!activeCoord?clarificationReplies(meeting,messages):[];
  const coordRunning=coord?.phase==="running";
  const coordHost=recipients[0];
  const canCoordinate=!!(meeting||mode==="chat")&&!!coordHost&&!/^\s*@all\b/i.test(draft)&&
    (recipients.length===1||draft.trimStart().toLowerCase().startsWith("@"+coordHost.name.toLowerCase()));
  const command=isCoordinationCommand(draft);
  const investigate=replyMode==="investigate";
  const canInvestigate=recipients.length===1&&coordHost.provider==="ollama"&&canRead(coordHost)&&
    !!(autonomous||space)&&!activeCoord&&!meeting?.participants.some(p=>!p.source.startsWith("Ollama"));
  const wantsCoord=!editing&&canCoordinate&&(replyMode==="coordinate"||replyMode==="auto"&&command);
  const automatic=canCoordinate&&!wantsCoord&&replyMode==="auto"&&recipients.length===1;
  const scopeKey=(autonomous||space)&&wantsCoord&&coordHost.provider==="ollama"?roomId+":"+space?.version+":"+coordHost.id:"";
  const liveSearch=!!scopeKey&&searchScope===scopeKey;
  useEffect(()=>{setSearchScope(autonomous?scopeKey:"");},[scopeKey,autonomous]);
  const cloudAllowed=!liveSearch&&!localOnly&&(!selectedOnly||board.sharing?.rounds);
  const coordIssue=activeCoord?"本串正在協調，請先完成或停止。":meeting?.phase==="running"?"請先暫停正式討論。":
    !cloudAllowed&&coordHost?.provider!=="ollama"?"目前未授權雲端參與自動討論，請改用地端召集人。":
    draft.trim().length>4000?"協調目標限 4,000 字。":"";
  const coordHint=coordIssue||coordHost?.name+" 會依前文選人、裁決技術分歧並回報建議 · "+
    (cloudAllowed&&questionMembers.some(m=>m.provider!=="ollama")?
      selectedOnly?"可能分享本次目標、核准文字與討論發言給雲端":"可能分享本次目標、近期對話與記憶給雲端":"僅使用本機與信任區網模型");
  const runs=[...(board.coordinationHistory??[]),...(coord?[coord]:[])];
  const cloud = [...new Set(recipients.filter(a => a.provider !== "ollama").map(sourceLabel))];
  const hint = checking || loading ? "正在檢查模型連線…" : issue ||
    (recipients.map(a => a.name).join(" → ")+" 回覆 · "+
      (cloud.length ? cloudNotice+cloud.join("、") : "僅使用本機與信任區網模型"));
  const questionHint=issue||("只問 "+recipients.map(a=>a.name).join("、")+" · 每人回答一次，不重讀、不改提案或投票"+
    (cloud.length?" · "+cloudNotice+cloud.join("、"):""));
  const archivedRoom = board.archives.find(r=>r.id===roomId);
  const room = archivedRoom ?? rooms.find(r=>r.id===roomId);
  const archived = !!archivedRoom;
  const canArchive = !meeting && !developing && !activeCoord;
  const running = flow?.phase === "running";
  const canShare=!localOnly&&(!selectedOnly||board.sharing?.rounds);
  const blocked=!advisor||!question||!choice?"找不到原成員。":
    choice.sharingRevision!==board.sharing?.revision||choice.version!==space?.version||choice.meetingId!==meeting?.id?"授權、工作區或討論已變更，請重新提問。":
    activeCoord?"請先完成目前的協調。":meeting?.phase==="running"?"請先暫停正式討論。":
    !canShare&&advisor.provider!=="ollama"?"尚未授權雲端協調。":question.body.length>4000?"協調限 4,000 字，請縮短問題。":"";
  const visibleFlow = meeting ? null : flow;
  const canStartFlow = !archived && !checking && !loading && !busy && !running && !meeting && !activeCoord;

  function revealFlow() {
    if (window.matchMedia("(max-width:1060px)").matches) setPanel(true);
    else setFold(false);
    setFlowReveal(count => count + 1);
  }
  const activeId = running && flow ? flow.roster[workingRole(flow)].id : undefined;
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  useEffect(() => {
    if (!activeCoord && !messages.at(-1)?.source?.startsWith("協調報告") && meeting?.phase==="decision" && decisionRef.current) decisionRef.current.scrollIntoView({block:"start"});
    else if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [messages.length, roomId, busy,meeting?.phase]);
  useEffect(() => {
    if ((!running && meeting?.phase!=="running") || loading) return;
    const timer = setInterval(() => load(roomId).catch(e=>setError(e.message)),2000);
    return () => clearInterval(timer);
  }, [running,roomId,loading,meeting?.phase]);
  useEffect(()=>{
    if(!coordRunning||loading)return;
    const ctrl=new AbortController();
    const since={roomId,id:coord.id,revision:coord.revision};
    let seen:CoordinationActivity["stage"]|"initial"="initial";
    async function watch(){
      while(!ctrl.signal.aborted){
        try{
          const result=await api<{changed:boolean;activity?:CoordinationActivity}>("watchCoordination",{...since,seen},ctrl.signal);
          if(ctrl.signal.aborted)break;
          if(result.activity){
            setActivity(result.activity);
            seen=result.activity.stage;
          }
          if(result.changed){
            await load(roomId);
            // Let React replace this subscription when the revision changes.
            await new Promise(resolve=>setTimeout(resolve,150));
          }
        }catch{
          if(ctrl.signal.aborted)break;
          await new Promise(resolve=>setTimeout(resolve,3000));
          if(!ctrl.signal.aborted)await load(roomId).catch(e=>setError(e.message));
        }
      }
    }
    void watch();
    return ()=>ctrl.abort();
  },[coordRunning,roomId,loading,coord?.id,coord?.revision]);
  useEffect(()=>{
    const box=feed.current;
    if(box&&partial&&box.scrollHeight-box.clientHeight-box.scrollTop<150)box.scrollTop=box.scrollHeight;
  },[partial]);
  async function launchMeeting(data:object) {
    await api("openMeeting",{roomId,...data});
    showMeeting(false);setDraft("");setError("");
    await load(roomId).catch(e=>setError(e.message));
  }
  async function controlMeeting(command:string,text?:string,answerIds?:number[],shareAnswers?:boolean) {
    if(!meeting || pending) return;
    waitForMeeting(true);setError("");
    try {
      await api("meeting",{roomId,id:meeting.id,revision:meeting.revision,command,text,answerIds,shareAnswers});
      if(command==="supplement")setDraft("");
      if(command==="cancel") selectMode("chat");
    } catch(e) {setError((e as Error).message);}
    finally {await load(roomId).catch(e=>setError(e.message));waitForMeeting(false);}
  }
  async function begin(data: object) {
    const result = await api<{roomId:string}>("startFlow",{...data,projectId:board.project?.id});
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
  async function deferReply(){
    if(!question||pending)return;
    waitForMeeting(true);
    chooseReply(undefined);
    try{
      await api("deferReply",{roomId,messageId:question.id});
      await load(roomId);
    }catch(e){setError((e as Error).message);}
    finally{waitForMeeting(false);}
  }
  async function confirmTeam(){
    if(!advisor||!choice||!question||blocked||pending||busy)return;
    waitForMeeting(true);setError("");
    try{
      await api("coordinate",{command:"start",roomId,questionId:question.id,topic:question.body,
        host:{id:choice.id,source:choice.source},liveSearch:inspect,version:choice.version,
        meetingId:choice.meetingId,policyRevision:choice.sharingRevision});
      chooseReply(undefined);await load(roomId);
    }catch(e){setError((e as Error).message);chooseReply(undefined);await load(roomId);}
    finally{waitForMeeting(false);}
  }
  function editQuestion(m:Message){
    if(draft.trim())return setError("請先處理輸入框中的草稿。");
    const [target]=JSON.parse(m.targets) as QuestionTarget[];
    setError("");
    setEditing(m.id);
    selectMode("chat");
    setSelection({key:modeKey,value:target.investigationScope?"investigate":target.auto?"auto":"single"});
    setDraft(m.body);
    input.current?.focus();
  }
  async function reviewItem(index:number,approve:boolean){
    if(!coord||pending)return;
    waitForMeeting(true);
    setError("");
    try{
      await api("reviewDraft",{roomId,id:coord.id,revision:coord.revision,index,approve});
      await load(roomId);
    }catch(e){setError((e as Error).message);}
    finally{waitForMeeting(false);}
  }
  async function send(retry?: {message: Message; agent: Member;single?:boolean}) {
    if (archived || running || request.current || checking || loading || pending || !roomId || (!retry && !draft.trim())) return;
    if(!retry&&replyMode==="coordinate"&&!canCoordinate)return setError("請指定一位主持人或改用其他回覆方式。");
    if(!retry&&investigate&&!canInvestigate)return setError("請點名一位有讀取權限的地端成員，並確認調查範圍與討論狀態。");
    if(!retry&&wantsCoord){
      if(coordIssue)return setError(coordIssue);
      waitForMeeting(true);setError("");
      try{
        await api("coordinate",{command:"start",roomId,topic:draft,wantsTasks:taskDraft,
          trigger:replyMode==="coordinate"?"manual":"command",host:{id:coordHost.id,source:sourceLabel(coordHost)},
          liveSearch,version:space?.version,meetingId:meeting?.id,policyRevision:board.sharing?.revision});
        setDraft("");setSearchScope("");setTaskChoice(undefined);setReplyMode("auto");
        await load(roomId);
      }catch(e){setError((e as Error).message);}
      finally{waitForMeeting(false);}
      return;
    }
    if (!meeting && !retry && mode!=="chat") {
      if(space&&mode==="develop")return setError("已綁定工作區。請先用團隊討論完成會前準備並核准方案。");
      if (developing) return setError("請先驗收或中止這次派工。");
      if(mode==="team") showMeeting(true);
      else setStarting("here");
      return;
    }
    if(!retry && !recipients.length) return;
    if(retry&&!retry.single&&suggestedHost(retry.message.targets)){
      chooseReply(retry.message.id);return;
    }
    const ctrl = new AbortController();
    request.current = ctrl;
    setBusy("傳送中"); setError("");
    const failures: string[] = [];
    try {
      const message = retry?.message ?? await api<Message>("send", {roomId,auto:automatic,investigate,replaces:editing, meetingId:meeting?.id,body:draft,version:space?.version,
        targets:recipients.map(a => ({id:a.id, source:sourceLabel(a)}))}, ctrl.signal);
      if (!retry) {
        setDraft("");setEditing(undefined);setTaskChoice(undefined);
        if(investigate||replyMode==="coordinate")setReplyMode("auto");
        setBoard(b => b.messages.some(row=>row.id===message.id)?b:({...b, messages:[...b.messages,message]}));
      }
      for (const agent of retry ? [retry.agent] : recipients) {
        if (ctrl.signal.aborted) break;
        setBusy(agent.name+(!retry&&automatic?" · 判斷是否需要協調並準備回覆":" · 等待模型回應"));
        setPartial("");
        try {
          const reply = await api<Message|{suggestion:string}>("reply", {roomId,single:retry?.single, messageId:message.id, agentId:agent.id}, ctrl.signal,
            agent.provider==="ollama"?event=>{
              if(ctrl.signal.aborted)return;
              setBusy(agent.name+" · "+(event.note??({waiting:"等待模型回應",thinking:"思考中",writing:"生成回覆中"})[event.stage]));
              if(event.delta)setPartial(text=>text+event.delta);
            }:undefined);
          if("suggestion" in reply){
            chooseReply(message.id);
            break;
          }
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
        <InquiryPanel key={roomId}/>
        <ModelPanel key={"models:"+roomId}/>
        <button onClick={()=>showSpace("scope")} disabled={!!busy||loading}><FolderOpen size={16}/>專案工作區{space?" · "+space.files.length+" 份":" · 加入資料"}</button>
        {board.sharing&&<button onClick={()=>showMemory(true)} disabled={!!busy||loading}>成員記憶 · {localOnly?"僅地端":selectedOnly?board.sharing.rounds?"核准文字與討論":"核准文字":"完整分享"}</button>}
        <small>{space?"快照 "+space.version.slice(0,8)+" · "+(localOnly?"本機與信任區網 Ollama":selectedOnly?"雲端不直接讀取快照":"可分享給受邀成員")+(autonomous?" · 自主唯讀已開啟":" · 點工作區重新掃描"):localOnly?"本機與信任區網 Ollama":autonomous?"已啟用專案唯讀調查":"加入本機路徑，讓成員共同閱讀"}</small>
        {board.meeting?.prep && board.meeting.prep.version===space?.version&&<button onClick={()=>showSpace("reports")}>準備報告</button>}
        {(space?.files.some(f=>f.editable)||!!board.workspace?.changes.length)&&<button onClick={()=>showSpace("changes")}>修改紀錄</button>}
      </div>}
      {activeCoord && coord ? <CoordinationBar run={coord} activity={activity}/> : meeting && <MeetingBar key={meeting.id+":"+meeting.revision} replies={replies} m={meeting} space={space} reports={()=>showSpace("reports")} busy={pending||!!busy} control={controlMeeting} review={()=>decisionRef.current?.scrollIntoView({block:"start"})}/>}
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
        {messages.map(m => <Fragment key={m.id}><MessageRow message={m} members={members} hasItems={runs.some(run=>run.anchor===m.replyTo&&!!run.items?.length)}
          pending={m.agentId || busy || running || archived ? [] : questionMembers.filter(a => {
            const targets = JSON.parse(m.targets) as {id: string; source: string;meetingId?:string;version?:string}[];
            return targets.some(t => t.meetingId===meeting?.id && t.version===space?.version && t.id === a.id && t.source === sourceLabel(a))
              && !messages.some(reply => reply.replyTo === m.id && reply.agentId === a.id);
          })}
          edit={!pending&&!editing&&!activeCoord&&(m.source===null||m.source==="會中提問"||m.source==="單人唯讀調查")?()=>editQuestion(m):undefined}
          retry={(agent,single) => send({message:m,agent,single})}
          task={archived || meeting ? undefined : () => open({kind:"task", body:m.body, owner:m.agentId ?? undefined})}/>
          {runs.filter(run=>m.replyTo===run.anchor&&run.phase==="done"&&!!run.items?.length).map(run=>run.items&&(
            <section className="draft-items" key={run.id}>
              <strong>逐項核准草案 · 已核准 {run.items.filter(t=>t.approvedAt).length} / {run.items.length}</strong>
              <p>核准只記錄同意的內容，派工與寫入另行確認。</p>
              {run.items.map((item,index)=><div key={index}>
                <b>{index+1}. {run.members[item.owner-1].name} · {item.deliverable}</b>
                <p>驗收條件　{item.acceptance}</p>
                <p>前置依賴　{item.prerequisite}</p>
                {item.approvedAt&&<small>已核准 · {new Date(item.approvedAt).toLocaleString("zh-TW")}　</small>}
                {!archived&&run.id===coord?.id&&<button className="mode-select" disabled={pending||!!busy||loading} onClick={()=>reviewItem(index,!item.approvedAt)}>
                  {item.approvedAt?"撤回核准":"核准此項"}</button>}
              </div>)}
            </section>))}
          {runs.filter(c=>c.anchor===m.id).map(c=><CoordinationPanel key={c.id} run={c} messages={messages}/>)}
        </Fragment>)}
        {meeting?.phase==="decision" && <div ref={decisionRef}><Decisions key={meeting.id+":"+meeting.revision} m={meeting}
          control={controlMeeting} approve={setStarting} busy={activeCoord||pending||!!busy||!!draft.trim()}/></div>}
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
          {editing&&<div className="coord-mode">正在更正第 {editing} 則，送出後原文保留供查閱。
            <button className="mode-select" disabled={!!busy} onClick={()=>{setEditing(undefined);setDraft("");setSelection({key:modeKey,value:"auto"});}}>取消修改</button>
          </div>}
          <MentionInput input={input} value={draft} setValue={setDraft} ready={questionMembers}
            placeholder={meeting?"用 @ 點名提問，或請他協調大家的意見。更新需求請按「補充需求」。":mode==="team"?"提出想討論的問題、目標或限制…":mode==="develop"?"輸入開發需求與驗收條件…":undefined}
            readOnly={pending || busy === "傳送中"} send={() => send()}/>
          {canCoordinate&&!!draft.trim()&&<div className="coord-mode" role="status">
            <b>{investigate?"唯讀調查 · "+coordHost.name+" · "+sourceLabel(coordHost):wantsCoord?"送出後直接由 "+coordHost.name+" 主持協調":automatic?coordHost.name+" 判斷是否需要協調，開始前會先詢問你":"單次提問"}</b>
            {investigate&&<small>{canInvestigate?"搜尋 "+(space?.scope.roots.map(r=>r.path)??board.project?.roots??[]).join("、")+" 的原始碼，含快照外檔案，沿用排除清單。送出後本串限地端。":"需一位有讀取權限的地端成員、可用來源，且目前討論限地端。"}</small>}
            {wantsCoord&&<label><input type="checkbox" checked={taskDraft} disabled={pending||!!busy}
              onChange={e=>setTaskChoice(e.target.checked)}/> 產生逐項核准的派工草案</label>}
            {scopeKey&&<label><input type="checkbox" checked={liveSearch} disabled={pending||!!busy}
              onChange={e=>setSearchScope(e.target.checked?scopeKey:"")}/> 本次搜尋原始碼</label>}
            {wantsCoord&&(autonomous||space)&&<small>{liveSearch?"限地端 · 搜尋全部綁定來源內的程式碼，含快照外檔案，保留排除清單。啟用後本串將限地端。":
              cloudAllowed&&selectedOnly&&questionMembers.some(m=>m.provider!=="ollama")?"含受限雲端時不提供原文":"只可檢索已綁定的快照"}</small>}
          </div>}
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
            {meeting?<button className="mode-select" disabled={!!editing||investigate||activeCoord||!!busy||pending||loading||!draft.trim()}
              title="把輸入內容交給全體成員，重新釐清與提案"
              onClick={()=>{
                if(confirm("將這段文字當作全隊的新需求？"+(space?"沿用已讀筆記並更新報告。":"")+"原提案與投票將失效。若只想問問題，請取消後按 Enter。"))
                  void controlMeeting("supplement",draft);
              }}>補充需求</button>:<select className="mode-select" aria-label="工作模式" disabled={!!editing||activeCoord||!!busy||running}
              value={mode} onChange={e=>selectMode(e.target.value as typeof mode)}>
              {Object.entries(modes).map(([key,label])=><option key={key} value={key} disabled={developing&&key!=="chat"||!!space&&key==="develop"}>{label}</option>)}
            </select>}
            {(canCoordinate||investigate||replyMode==="coordinate")&&<select className="mode-select" title="主持協調與唯讀調查只套用本次" aria-label="回覆方式" disabled={pending||!!busy}
              value={replyMode} onChange={e=>setReplyMode(e.target.value)}>
              <option value="auto">自主判斷</option>
              <option value="single">僅詢問</option>
              <option value="investigate" disabled={!canInvestigate}>唯讀調查</option>
              {!editing&&<option value="coordinate" disabled={!canCoordinate}>主持協調</option>}
            </select>}
            {busy ? <button className="send" title="停止" onClick={() => request.current?.abort()}><Square size={15} fill="currentColor"/></button> :
              <button className="send" title={wantsCoord?"直接交給 "+coordHost.name+" 協調":meeting?"送出提問":"傳送訊息"} disabled={replyMode==="coordinate"&&!canCoordinate || investigate&&!canInvestigate || wantsCoord&&!!coordIssue || running || pending || !draft.trim() || ((meeting || mode==="chat") && !recipients.length) || checking || loading} onClick={() => send()}>{editing?"更正並重送":investigate?"開始調查":wantsCoord?"交給 "+coordHost.name+" 協調":(meeting||mode==="chat")&&"提問"}<ArrowUp size={20} strokeWidth={2.5}/></button>}
          </div>
        </div>}
        <div className="hint"><div className={(meeting || mode==="chat") && issue && !checking ? "routing-error" : ""} aria-live="polite">
          {running ? "自動派工進行中，暫停一般訊息" : investigate ? "只由指定成員查證 · 不改檔、不派工" : wantsCoord ? coordHint : automatic ? hint : meeting ? questionHint :
            mode==="team"?space?"全員讀完快照並就緒後開始討論。":"送出後選擇成員，核准前只討論。":mode==="develop"?"送出後確認需求、分工及工具權限。":hint}</div>
          <span>Enter {editing?"更正":investigate?"調查":wantsCoord?"協調":meeting?"提問":"傳送"}　Shift + Enter 換行</span>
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
            <MemberStatus id={m.id} coord={coord} meeting={meeting} hasReplies={replies.length>0} space={space}/>
            {running && flow && <small className={activeId===m.id ? "working":""}>
              {activeId===m.id ? "● "+stageLabel(flow)+"中" :
                steps.slice(flow.index+1).some(s=>flow.roster[s.role].id===m.id) ? "等待交接" :
                steps.some(s=>flow.roster[s.role].id===m.id) ? "已回報" : ""}
            </small>}
            <small title={sourceLabel(m)}>{m.provider==="ollama" ? "Ollama · "+m.model : sourceLabel(m)}</small>
            {m.provider==="ollama" && <small>{m.ollamaHost} · {m.ollamaContext?m.ollamaContext.toLocaleString()+" tokens":"主機預設"}</small>}
            {!checking && !available(m,health) && <small>未連線</small>}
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
    {advisor&&question&&choice&&!busy&&!archived&&<Modal title={advisor.name+" 想確認你的需求"} close={deferReply}>
      <div className="reply-choice">
        <p>{choice.suggestion}</p>
        <button className="outline" disabled={pending||loading||checking||running} onClick={()=>{
          chooseReply(undefined);void send({message:question,agent:advisor,single:true});
        }}>只需要你的意見<small>只由 {advisor.name} 再回答一次，不召集其他人。</small></button>
        <button className="outline" disabled={!!blocked||pending||loading||checking||running} onClick={confirmTeam}>
          請你協調其他成員的意見
          <small>{blocked||("由 "+advisor.name+" 選人討論、處理分歧並回報結論。")}</small>
        </button>
        {!blocked&&(autonomous||space)&&advisor.provider==="ollama"&&<label><input type="checkbox" disabled={pending}
          checked={inspect} onChange={e=>setInspect(e.target.checked)}/> 本次搜尋原始碼（只適用於協調）</label>}
        {!blocked&&<small>{inspect?"僅地端。唯讀搜尋綁定來源，含快照外程式碼，啟用後本串將限地端。":
          canShare&&questionMembers.some(m=>m.provider!=="ollama")?
          selectedOnly?"可能分享本次問題、核准文字及討論發言給雲端。":"可能分享本次問題、對話及工作區資料給雲端。":"僅地端成員參與。"}</small>}
        <footer><button disabled={pending} className="outline" onClick={deferReply}>取消</button></footer>
      </div>
    </Modal>}
    {memoryOpen&&board.sharing&&<MemoryDialog key={roomId} close={()=>showMemory(false)} sync={id=>controlMeeting("replaceModel",id)}/>}
    {workspace&&<SpaceDialog initial={workspace} control={controlMeeting} close={()=>showSpace(undefined)} busy={pending}/>}
    {opening && <StartMeeting space={space} topic={draft} ready={ready} settings={settings} start={launchMeeting} close={()=>showMeeting(false)}/>}
    {starting && (!approval || goal) && <StartFlow cloudAllowed={starting!=="new"&&!localOnly&&!selectedOnly} ready={ready} draft={goal??draft} start={begin} close={()=>setStarting(undefined)}
      roomId={starting==="new"?undefined:roomId} title={approval?meeting?.plans[approval.primary].title:undefined}
      decision={approval} host={approval?meeting?.participants[0].id:undefined} repairs={meeting?.settings.repairs??settings.repairs}/>}
  </>;
}
