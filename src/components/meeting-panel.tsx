import { useState } from "react";
import { Check, Pause, Play, Users, X } from "lucide-react";
import {useWorkspace} from "./workspace";
import { Readiness } from "./space-dialog";
import { readerLabel,type Space } from "@/lib/space";
import { Modal } from "./chat-dialogs";
import { sourceLabel, type Member } from "@/lib/chat";
import { roleLabels } from "@/lib/ui-text";
import { stages, unanimous, votes, type Meeting, type Decision, type Settings } from "@/lib/meeting";

export function StartMeeting({ready,settings,topic,start,close,space}:{
  space?:Space|null;
  ready:Member[];settings:Settings;topic:string;start:(body:object)=>Promise<void>;close:()=>void
}) {
  const [waiting,wait]=useState(false);
  const [error,setError]=useState("");
  const {board}=useWorkspace();
  const unavailable=board.members.filter(a=>a.status==="active"&&!ready.some(b=>b.id===a.id));
  const [acknowledge,ack]=useState(false);
  const hosts=ready.filter(a=>a.roles.includes("pm"));
  const [host,choose]=useState(settings.host||hosts[0]?.id);
  const [excluded,exclude]=useState<string[]>([]);
  const participants=ready.filter(a=>a.id===host || !excluded.includes(a.id))
    .sort((a,b)=>Number(b.id===host)-Number(a.id===host));
  const first=(settings.min+1+(space?space.batches.length+1:0))*participants.length+3;
  const [limit,changeLimit]=useState(settings.calls);
  const [manual,ask]=useState(settings.manual);
  const sources=[...new Set(participants.filter(a=>a.provider!=="ollama").map(sourceLabel))];
  return <Modal title="發起團隊討論" close={waiting?()=>{}:close}>
    <form onSubmit={async e=>{
      e.preventDefault();wait(true);
      try {await start({topic,version:space?.version,settings:{...settings,host,manual,calls:limit},participants:participants.map(a=>({id:a.id,source:sourceLabel(a)}))});}
      catch(e){setError((e as Error).message);wait(false);}
    }}>
      <div className="topic-review">{topic}</div>
      <label>主持人<select value={host??""} required onChange={e=>choose(e.target.value)}>
        {!hosts.some(a=>a.id===host) && <option value="">請選擇可用的專案經理</option>}
        {hosts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select></label>
      <fieldset className="team-picker"><legend>參與成員 · {participants.length} 人</legend>
        {ready.map(a=><label key={a.id}><input type="checkbox" checked={a.id===host||!excluded.includes(a.id)} disabled={a.id===host}
          onChange={e=>exclude(e.target.checked?excluded.filter(id=>id!==a.id):[...excluded,a.id])}/>
          {a.name} · {a.roles.map(r=>roleLabels[r]).join("、")} <small>{sourceLabel(a)}</small></label>)}
      </fieldset>
      {space&&unavailable.length>0&&<fieldset className="source-info">
        <legend>本次未加入的成員</legend>
        <small>{unavailable.map(a=>a.name+"（"+sourceLabel(a)+"）").join("、")}</small>
        <small>{space.local||board.workspace?.restricted?"本串限地端。若想讓雲端成員閱讀，須在首次使用前確認可分享並取消每個來源的地端限制。":""}請確認連線、來源與讀取權限。</small>
        <label><input type="checkbox" checked={acknowledge} required onChange={e=>ack(e.target.checked)}/>我確認只等候上方勾選的成員</label>
      </fieldset>}
      <div className="board-tools">
        {space&&<>
          <strong>會前準備 · {space.files.length} 份檔案 · {space.batches.length} 批</strong>
          <small>全員會先取得同一份快照，逐段閱讀並提交報告。{space.local?"只允許地端模型。":"快照原文會提供給所選模型，請先核對授權。"}</small>
          <fieldset><label><input type="checkbox" checked={manual} onChange={e=>ask(e.target.checked)}/>全員就緒後，等我確認才開始討論</label></fieldset>
          <label>本次呼叫上限<input type="number" min={5} max={5000} required value={limit} onChange={e=>changeLimit(Number(e.target.value))}/></label>
          {limit<first&&<small>目前額度不足以完成整個流程，會保留進度並暫停。</small>}
        </>}
        <small>由一人主持。每位成員皆可跨角色提案、提出異議，並各自表決。</small>
        <strong>{settings.min} 至 {settings.max} 輪 · 目標 {settings.target} 個共識方案</strong>
        <small>獨立提案 → 交叉評論 → 整理方案 → 分別表決。預計至少 {first} 次呼叫，上限 {limit} 次。達上限會暫停。</small>
        <small>依勾選名單參與，文中的 @ 不會改變名單。{sources.length?"將分享需求、近期對話和各輪發言至 "+sources.join("、")+"，會使用訂閱額度。":"僅使用地端模型。"}核准前不執行開發工具。</small>
      </div>
      {(!hosts.length||participants.length<2) && <div role="alert">至少需要一位專案經理與另一位已連線成員。</div>}
      {error && <div role="alert">{error}</div>}
      <footer><button type="button" className="outline" disabled={waiting} onClick={close}>取消</button>
        <button className="primary" disabled={waiting||!!space&&unavailable.length>0&&!acknowledge||participants.length<2||!hosts.some(a=>a.id===host)}>{space?"開始會前準備":"開始討論"}</button></footer>
    </form>
  </Modal>;
}

export function memberProgress(m:Meeting,id:string) {
  const i=m.participants.findIndex(a=>a.id===id);
  if(i<0) return "未參與本次討論";
  if(m.stage==="prepare"&&m.prep)return readerLabel(m.prep.readers[i]);
  if(m.phase==="decision") return "已表決";
  if(m.phase==="question") return "等待你補充";
  if(m.phase==="paused") return "討論暫停";
  if(i===m.cursor) return "● "+stages[m.stage]+"中";
  if(["clarify","summary","options"].includes(m.stage)) return "等待主持人";
  return i<m.cursor?"已完成"+stages[m.stage]:"等待"+stages[m.stage];
}

type Control=(command:string,text?:string)=>Promise<void>;
export function MeetingBar({m,control,busy,review,space,reports}:{space?:Space|null;reports:()=>void;m:Meeting;control:Control;busy:boolean;review:()=>void}) {
  const capped=m.calls>=m.settings.calls;
  const running=m.phase==="running";
  return <section className="flow-panel meeting-bar" aria-label="團隊討論進度">
    <div className="flow-actions">
      <Users size={16}/><b role="status">{m.phase==="prepared"?"等待確認":running&&m.stage==="prepare"?"會前準備中":running?m.participants[m.cursor].name+" · "+stages[m.stage]+"中":
        m.phase==="paused"?"討論暫停":m.phase==="question"?"等待你補充":"等待你決策"}</b>
      <span>{m.round?"第 "+m.round+" / "+m.settings.max+" 輪":m.stage==="prepare"?"共同閱讀":"需求釐清"} · 呼叫 {m.calls}/{m.settings.calls}</span>
      {m.phase==="prepared"&&<button disabled={busy} onClick={()=>{
        if(m.prep?.changed) {if(confirm("確認使用已讀取的舊快照繼續？"))control("keepVersion");}
        else control("beginDiscussion");
      }}>{m.prep?.changed?"沿用舊快照":"開始討論"}</button>}
      {m.phase==="question" && <button disabled={busy} onClick={()=>control("proceed")}>依現有資訊提案</button>}
      {running && <button disabled={busy} onClick={()=>control("pause")}><Pause size={13}/>暫停</button>}
      {m.phase==="paused" && (!capped || m.calls<5000) &&
        <button disabled={busy} onClick={()=>control(capped?"extend":"resume")}><Play size={13}/>{capped?"增加 "+Math.min(5000-m.calls,10)+" 次並繼續":"繼續討論"}</button>}
      {m.phase==="decision" && <button onClick={review}>查看方案</button>}
      <button className="stop-flow" disabled={busy} onClick={()=>{if(confirm("結束討論並保留紀錄？不會派工。")) control("cancel");}}><X size={14}/>結束討論</button>
    </div>
    {m.stage==="prepare"&&space&&m.prep&&<Readiness m={m} s={space} open={reports}/>}
    {running && m.stage!=="prepare" && <div className="team-meter">{m.participants.map(p=>
      <span key={p.id} className={m.participants[m.cursor].id===p.id?"current":""}>{p.name} · {memberProgress(m,p.id)}</span>)}</div>}
    {m.note && <small>{m.note}</small>}
  </section>;
}

export function Decisions({m,approve,control,busy,readOnly=false}:{
  m:Meeting;approve:(d:Decision)=>void;control:Control;busy:boolean;readOnly?:boolean
}) {
  const [primary,pick]=useState(m.decision?.primary??-1);
  const [backup,second]=useState(m.decision?.backup??-1);
  const [trigger,when]=useState(m.decision?.trigger??"");
  const [notes,write]=useState(m.decision?.notes??"");
  const [override,agree]=useState(false);
  const disputed=[primary,backup].some(i=>i>=0&&!unanimous(m,i));
  return <section className="decisions" aria-label="方案決策">
    <header><span>{m.round} 輪討論 · {m.participants.length} 人表決</span>
      <h2>{readOnly?"已核准的決策":"請確認方案"}</h2>
      <p>{readOnly?"已將核准內容記入派工需求。":m.note}</p></header>
    {m.plans.map((p,i)=><article key={i}>
      <div className="plan-title"><strong>{i+1}．{p.title}</strong>
        <span className={unanimous(m,i)?"consensus":"dissent"}>{unanimous(m,i)?"全體同意":"未達共識"} · {m.ballots.filter(b=>b[i].vote==="yes").length}/{m.participants.length}</span></div>
      <p>{p.method}</p>
      <dl><dt>優點</dt><dd>{p.pros}</dd><dt>成本與風險</dt><dd>{p.risks}</dd><dt>驗收條件</dt><dd>{p.acceptance}</dd></dl>
      <details open={!unanimous(m,i)}><summary>查看逐票理由</summary>
        {m.ballots.map((row,j)=><p key={j}><b>{m.participants[j].name} · {votes[row[i].vote]}</b>　{row[i].reason}</p>)}</details>
    </article>)}
    <form onSubmit={e=>{
      e.preventDefault();
      if(!readOnly && primary>=0) approve({id:m.id,revision:m.revision,primary,backup:backup<0?undefined:backup,trigger:backup<0?"":trigger.trim(),notes:notes.trim(),override:disputed&&override});
    }}>
      <div className="plan-choice">
        <label>主方案<select required disabled={readOnly} value={primary<0?"":primary} onChange={e=>{
          const index=Number(e.target.value);pick(index);agree(false);if(backup===index){second(-1);when("");}
        }}>
          <option value="" disabled>請選擇主方案</option>
          {m.plans.map((p,i)=><option value={i} key={i}>{p.title}</option>)}</select></label>
        <label>備用方案<select disabled={readOnly} value={backup} onChange={e=>{second(Number(e.target.value));agree(false);when("");}}>
          <option value={-1}>不指定備案</option>
          {m.plans.map((p,i)=><option value={i} key={i} disabled={i===primary}>{p.title}</option>)}</select></label>
      </div>
      {backup>=0 && <label>考慮切換的條件（切換前需再次核准）<input required readOnly={readOnly} maxLength={600} value={trigger} onChange={e=>when(e.target.value)}/></label>}
      {(!readOnly||notes) && <label>決策補充<textarea readOnly={readOnly} rows={2} maxLength={1500} value={notes} onChange={e=>write(e.target.value)} placeholder="例如先完成原型，量測啟動速度。"/></label>}
      {!readOnly && disputed && <label className="override"><input type="checkbox" required checked={override} onChange={e=>agree(e.target.checked)}/>我已閱讀異議，決定採用未達共識的方案。</label>}
      {!readOnly && <footer>
        {m.round<8 && m.calls<m.settings.calls && <button className="outline" type="button" disabled={busy} onClick={()=>control("continue")}>再討論一輪</button>}
        <button className="primary" disabled={busy||primary<0||disputed&&!override||backup>=0&&!trigger.trim()}><Check size={16}/>下一步，確認派工</button>
      </footer>}
    </form>
  </section>;
}
