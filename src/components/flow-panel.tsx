import Link from "next/link";
import type { Decision } from "@/lib/meeting";
import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, CircleStop, Play, RotateCw } from "lucide-react";
import { Modal } from "./chat-dialogs";
import { sourceLabel, type Member } from "@/lib/chat";
import { roleLabels as roles } from "@/lib/ui-text";
import { recipes, missingTools, type Recipe, type FlowRole, flowLabel, rosterFor, steps, type Flow, type FlowResumePlan } from "@/lib/dispatch";

export function StartFlow({ready, draft, close, start, roomId, cloudAllowed, decision, title, repairs, host}: {
  roomId?:string; cloudAllowed:boolean; decision?:Decision; title?:string; repairs:number; host?:string;
  ready:Member[]; draft:string; close:()=>void; start:(body:object)=>Promise<void>;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [submitting,setSubmitting] = useState(false);
  const [error,setError] = useState("");
  const roster = rosterFor(ready);
  const [recipe,setRecipe]=useState<Recipe|"">("");
  const [builder,setBuilder]=useState<"engineer"|"reviewer">("engineer");
  const [people,setPeople]=useState<Partial<Record<FlowRole,string>>>({pm:host});
  const selected=(role:FlowRole)=>ready.find(a=>a.id===(people[role]??roster?.[role].id));
  const cloudBlocked=!cloudAllowed&&steps.some(({role})=>{
    const member=selected(role);
    return member&&member.provider!=="ollama";
  });
  const gaps=recipe ? steps.slice(0,4).flatMap(({role})=>{
    const m=selected(role);
    const missing=m ? missingTools(m,{recipe,builder},role) : [];
    return missing.length ? [m!.name+" 缺少"+missing.join("、")] : [];
  }) : [];
  return <Modal title={decision?"核對方案與派工權限":"自動派工"} close={submitting ? ()=>{} : close}>
    <form onSubmit={async e=>{
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const plan = {...roster};
      for (const role of Object.keys(plan) as (keyof typeof plan)[]) {
        const person = selected(role);
        if (person) plan[role]={id:person.id,name:person.name,source:sourceLabel(person)};
      }
      setSubmitting(true);
      try {
        await start({key,roomId,decision,repairs,roster:plan, title:form.get("title"),goal:decision?draft:form.get("goal"),needProof:!recipe && form.has("proof"),project:recipe ? {recipe,builder} : undefined});
      } catch(e) {setError((e as Error).message); setSubmitting(false);}
    }}>
      <label>專案名稱<input name="title" defaultValue={title?.slice(0,60)} maxLength={60} required placeholder="例如：第一個視窗程式"/></label>
      <label>{decision?"待核准的派工內容":"原始需求"}<textarea name="goal" readOnly={!!decision} defaultValue={draft} rows={decision?7:4} required maxLength={decision?100000:16000}
        placeholder={roomId?"請描述交付物與驗收條件。":"描述交付物與驗收條件。系統會建立新討論，不會帶入舊訊息。"}/></label>
      {roomId && <small>在此討論串建立任務。只有上方需求及後續派工成果會傳給下方成員，請先核對內容。</small>}
      <div className="pair">
        {steps.slice(0,4).map(({role,label})=><label key={role}>{label} · {roles[role]}
          <select disabled={!!host && role==="pm"} name={role} required value={selected(role)?.id??""} onChange={e=>setPeople({...people,[role]:e.target.value})}>
            {ready.filter(m=>m.roles.includes(role)).map(m=><option key={m.id} value={m.id}>{m.name} · {sourceLabel(m)}</option>)}
          </select>
        </label>)}
      </div>
      <label>交付方式<select value={recipe} onChange={e=>setRecipe(e.target.value as Recipe|"")}>
        <option value="">文字協作 · 不執行工具</option>
        {Object.entries(recipes).map(([k,v])=><option key={k} value={k}>自動建置 · {v}</option>)}
      </select></label>
      {recipe ? <div className="board-tools">
        <label>建置及打包負責人<select value={builder} onChange={e=>setBuilder(e.target.value as typeof builder)}>
          <option value="engineer">{selected("engineer")?.name} · 工程師</option>
          <option value="reviewer">{selected("reviewer")?.name} · 審查人員</option>
        </select></label>
        <small>{selected("engineer")?.name} 寫入檔案 → {selected(builder)?.name} 建置 → {selected("reviewer")?.name} 讀檔審查 → {selected("qa")?.name} 測試 → {selected(builder)?.name} 打包 ZIP → 專案經理彙整</small>
        <small>{recipe==="win32" ? "單檔 main.cpp。需要 Windows、MSVC 與 SDK。檢查 x64 GUI 格式與匯入表，不會啟動 EXE。視窗互動仍需實測。" : "單檔 solve(input) 函式。使用 JSON 輸入與輸出，在隔離的 QuickJS 中執行 QA 案例。"}</small>
        <small>在 deliveries 建立獨立目錄。程式碼與紀錄會傳給參與成員的模型，失敗最多自動修正 {repairs} 次，會使用訂閱額度。</small>
        {gaps.length>0 && <div role="alert">{gaps.join("。")}。請到成員的工作模式調整授權。</div>}
      </div> : <>
      <fieldset><label><input type="checkbox" name="proof"/>審查後暫停，等我提供實測結果再交給測試人員</label></fieldset>
      <small>{roomId?"":"另開討論並建立看板任務。"}成員會依序收到需求與前面成果，最後由專案經理彙整。最多自動退回修正 {repairs} 次，會使用各自的方案額度。網站不會執行產出的程式。</small></> }
      {cloudBlocked&&<div role="alert">{roomId?"雲端派工需在「成員記憶」開啟完整分享，或改選地端成員。":"新討論串預設未授權雲端派工。請改選地端成員，或先建立討論串，在「成員記憶」開啟完整分享後，以「開發執行」送出需求。"}</div>}
      {(!roster || !selected("pm")) && <div role="alert">請先確認專案經理、工程師、審查與測試角色都有可用成員。</div>}
      {error && <div role="alert">{error}</div>}
      <footer><button type="button" className="outline" onClick={close} disabled={submitting}>取消</button>
        <button className="primary" disabled={cloudBlocked || !roster || !selected("pm") || submitting || !!gaps.length}><Play size={15}/>{submitting ? "建立中…" : decision?"核准方案並開始派工":roomId?"確認派工":"從零啟動"}</button></footer>
    </form>
  </Modal>;
}

export function FlowPanel({flow:f,control,download,reveal,start,canStart,previewResume}: {
  flow:Flow; download?:string; control:(command:string,proof?:string,revision?:number)=>Promise<void>;
  reveal:number; start?:()=>void; canStart:boolean; previewResume?:()=>Promise<FlowResumePlan>;
}) {
  const [waiting,setWaiting] = useState(false);
  const [evidence,setEvidence] = useState(false);
  const [resume,setResume] = useState<FlowResumePlan>();
  const [error,setError] = useState("");
  const [display,setDisplay] = useState<{phase:Flow["phase"];open:boolean}>();
  const detailsId = useId();
  const summary = useRef<HTMLButtonElement>(null);
  const lastReveal = useRef(reveal);
  const finished = f.phase==="done" || f.phase==="cancelled";
  const expanded = display?.phase===f.phase ? display.open : !finished && f.phase!=="running";

  useEffect(()=>{
    if (lastReveal.current===reveal) return;
    lastReveal.current=reveal;
    setDisplay({phase:f.phase,open:true});
    summary.current?.closest(".people")?.scrollTo({top:0});
    summary.current?.focus({preventScroll:true});
  },[reveal,f.phase]);

  async function act(command:string,proof?:string,revision?:number) {
    setWaiting(true);
    setError("");
    try {
      await control(command,proof,revision);
      setEvidence(false);
      setResume(undefined);
    } catch(e) {
      setError((e as Error).message);
    } finally {
      setWaiting(false);
    }
  }
  async function openResume() {
    if (!previewResume) return;
    setWaiting(true);
    setError("");
    try { setResume(await previewResume()); }
    catch (e) { setError((e as Error).message); }
    finally { setWaiting(false); }
  }

  function closeResume() {
    if (waiting) return;
    setResume(undefined);
    setError("");
  }

  const live=f.phase==="running";
  const progress=steps.map((s,index)=>({label:s.label as string,role:s.role,index}));
  if(f.project) {
    progress.splice(2,0,{role:f.project.builder,label:"建置",index:1.5});
    progress.splice(5,0,{role:f.project.builder,label:"打包",index:3.5});
  }
  const cursor=f.operation==="build"?1.5:f.operation==="pack"?3.5:f.index;
  return <section id="dispatch-panel" className={"flow-panel "+f.phase} aria-label="派工進度">
    <div className="dispatch-summary">
      <button ref={summary} aria-expanded={expanded} aria-controls={detailsId}
        onClick={()=>setDisplay({phase:f.phase,open:!expanded})}>
        <ChevronDown size={16}/><span><b>自動派工</b><small role="status">{flowLabel(f)}</small></span>
      </button>
      {download && <a href={download} download>下載 ZIP</a>}
    </div>
    {f.phase==="cancelled" && previewResume && <div className="flow-actions dispatch-resume">
      <button disabled={!canStart || waiting} onClick={openResume}><Play size={14}/>恢復派工</button>
    </div>}
    {error && !evidence && !resume && <small className="dispatch-error" role="alert">{error}</small>}
    <div id={detailsId} className="dispatch-details" hidden={!expanded}>
      <ol>{progress.map(s=>{
        const done = (s.index<cursor || ["done","ready"].includes(f.phase)) && !(s.role==="qa" && f.unverified);
        return <li key={s.label} className={done ? "passed" : live && s.index===cursor ? "now":""}>
          {done ? <Check size={13}/> : <i/>}{f.roster[s.role].name} {s.label}
        </li>;
      })}</ol>
      {f.project && <div className="project-status">{recipes[f.project.recipe]} · 已修正 {f.changes}/{f.repairs??2} 次{f.output && <details><summary>工作目錄</summary>deliveries/{f.output.dir}</details>}</div>}
      {f.note && <small>{f.note}</small>}
      <div className="flow-actions">
        {f.phase==="failed" && <button disabled={waiting} onClick={()=>act("retry")}><RotateCw size={14}/>重試此步</button>}
        {(f.phase==="verify" || (f.phase==="ready" && f.unverified)) && <button disabled={waiting} onClick={()=>setEvidence(true)}>提供驗證</button>}
        {f.phase==="ready" && !f.unverified && <button disabled={waiting} onClick={()=>act("accept")}><Check size={15}/>確認驗收</button>}
        {!finished &&
          <button className="stop-flow" disabled={waiting} onClick={()=>act("cancel")}><CircleStop size={15}/>中止任務</button>}
        <Link href={"/tasks/"+f.taskId}>查看任務</Link>
        {start && !live && <button disabled={!canStart} onClick={start}>新增派工</button>}
      </div>
    </div>
    {resume && f.phase==="cancelled" && <Modal title="恢復派工" close={closeResume}>
      <form onSubmit={e=>{e.preventDefault();void act("resume",undefined,resume.revision);}}>
        <div><strong>下一步</strong><p>{resume.next}。</p></div>
        <small>沿用原討論串、任務及已完成的成果。若中止時有步驟尚未完成，會從該步驟重新執行。</small>
        {error && <div role="alert">{error}</div>}
        <footer>
          <button type="button" className="outline" onClick={closeResume} disabled={waiting}>取消</button>
          <button className="primary" disabled={waiting}>{waiting ? "恢復中…" : "確認恢復派工"}</button>
        </footer>
      </form>
    </Modal>}
    {evidence && <Modal title="提供本機驗證結果" close={()=>{if (!waiting) {setEvidence(false);setError("");}}}>
      <form onSubmit={e=>{e.preventDefault();act("verify",String(new FormData(e.currentTarget).get("proof")));}}>
        <label>實際執行的步驟及結果<textarea required name="proof" maxLength={3000} rows={6}/></label>
        <small>紀錄會出現在此討論中，並傳給後續成員。請勿貼入金鑰或密碼。</small>
        {error && <div role="alert">{error}</div>}
        <button className="primary" disabled={waiting}>交給測試人員</button>
      </form>
    </Modal>}
  </section>;
}
