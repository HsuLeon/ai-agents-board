import Link from "next/link";
import { useState } from "react";
import { Check, CircleStop, Play, RotateCw } from "lucide-react";
import { Modal } from "./chat-dialogs";
import { sourceLabel, type Member } from "@/lib/chat";
import { roleLabels as roles } from "@/lib/ui-text";
import { recipes, missingTools, type Recipe, type FlowRole, flowLabel, rosterFor, steps, type Flow } from "@/lib/dispatch";

export function StartFlow({ready, draft, close, start}: {
  ready:Member[]; draft:string; close:()=>void; start:(body:object)=>Promise<void>;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [submitting,setSubmitting] = useState(false);
  const [error,setError] = useState("");
  const roster = rosterFor(ready);
  const [recipe,setRecipe]=useState<Recipe|"">("");
  const [builder,setBuilder]=useState<"engineer"|"reviewer">("engineer");
  const [people,setPeople]=useState<Partial<Record<FlowRole,string>>>({});
  const selected=(role:FlowRole)=>ready.find(a=>a.id===(people[role]??roster?.[role].id));
  const gaps=recipe ? steps.slice(0,4).flatMap(({role})=>{
    const m=selected(role);
    const missing=m ? missingTools(m,{recipe,builder},role) : [];
    return missing.length ? [m!.name+" 缺少"+missing.join("、")] : [];
  }) : [];
  return <Modal title="自動派工" close={submitting ? ()=>{} : close}>
    <form onSubmit={async e=>{
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const plan = {...roster};
      for (const role of Object.keys(plan) as (keyof typeof plan)[]) {
        const person = ready.find(m=>m.id===form.get(role));
        if (person) plan[role]={id:person.id,name:person.name,source:sourceLabel(person)};
      }
      setSubmitting(true);
      try {
        await start({key, roster:plan, title:form.get("title"),goal:form.get("goal"),needProof:!recipe && form.has("proof"),project:recipe ? {recipe,builder} : undefined});
      } catch(e) {setError((e as Error).message); setSubmitting(false);}
    }}>
      <label>專案名稱<input name="title" maxLength={60} required placeholder="例如：第一個視窗程式"/></label>
      <label>原始需求<textarea name="goal" defaultValue={draft} rows={4} required maxLength={16000}
        placeholder="描述交付物與驗收條件。系統會建立新討論，不會帶入舊訊息。"/></label>
      <div className="pair">
        {steps.slice(0,4).map(({role,label})=><label key={role}>{label} · {roles[role]}
          <select name={role} required value={selected(role)?.id??""} onChange={e=>setPeople({...people,[role]:e.target.value})}>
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
        <small>在 deliveries 建立獨立目錄。程式碼與紀錄會傳給參與成員的模型，失敗最多自動修正兩次，會使用訂閱額度。</small>
        {gaps.length>0 && <div role="alert">{gaps.join("。")}。請到成員的工作模式調整授權。</div>}
      </div> : <>
      <fieldset><label><input type="checkbox" name="proof"/>審查後暫停，等我提供實測結果再交給測試人員</label></fieldset>
      <small>另開討論並建立看板任務。成員會依序收到需求與前面成果，最後由專案經理彙整。最多自動退回修正一次，會使用各自的方案額度。網站不會執行產出的程式。</small></> }
      {!roster && <div role="alert">請先確認專案經理、工程師、審查與測試角色都有可用成員。</div>}
      {error && <div role="alert">{error}</div>}
      <footer><button type="button" className="outline" onClick={close} disabled={submitting}>取消</button>
        <button className="primary" disabled={!roster || submitting || !!gaps.length}><Play size={15}/>{submitting ? "建立中…" : "從零啟動"}</button></footer>
    </form>
  </Modal>;
}

export function FlowPanel({flow:f,control,download}: {
  flow:Flow; download?:string; control:(command:string,proof?:string)=>Promise<void>;
}) {
  const [waiting,setWaiting] = useState(false);
  const [evidence,setEvidence] = useState(false);
  async function act(command:string,proof?:string) {
    setWaiting(true);
    try {await control(command,proof); setEvidence(false);}
    finally {setWaiting(false);}
  }
  const live=f.phase==="running";
  const progress=steps.map((s,index)=>({label:s.label as string,role:s.role,index}));
  if(f.project) {
    progress.splice(2,0,{role:f.project.builder,label:"建置",index:1.5});
    progress.splice(5,0,{role:f.project.builder,label:"打包",index:3.5});
  }
  const cursor=f.operation==="build"?1.5:f.operation==="pack"?3.5:f.index;
  return <section className={"flow-panel "+f.phase} aria-label="派工進度">
    <div className="flow-actions"><Link href={"/tasks/"+f.taskId}>自動派工</Link>
      <b role="status">{flowLabel(f)}</b>
      {f.phase==="failed" && <button disabled={waiting} onClick={()=>act("retry")}><RotateCw size={14}/>重試此步</button>}
      {download && <a href={download} download>下載 ZIP</a>}
      {(f.phase==="verify" || (f.phase==="ready" && f.unverified)) && <button disabled={waiting} onClick={()=>setEvidence(true)}>提供驗證</button>}
      {f.phase==="ready" && !f.unverified && <button disabled={waiting} onClick={()=>act("accept")}><Check size={15}/>確認驗收</button>}
      {!["done","cancelled"].includes(f.phase) &&
        <button className="stop-flow" disabled={waiting} onClick={()=>act("cancel")}><CircleStop size={15}/>中止任務</button>}
    </div>
    <ol>{progress.map(s=>{
      const done = (s.index<cursor || ["done","ready"].includes(f.phase)) && !(s.role==="qa" && f.unverified);
      return <li key={s.label} className={done ? "passed" : live && s.index===cursor ? "now":""}>
        {done ? <Check size={13}/> : <i/>}{f.roster[s.role].name} {s.label}
      </li>;
    })}</ol>
    {f.project && <div className="project-status">{recipes[f.project.recipe]} · 已修正 {f.changes}/2 次{f.output && <details><summary>工作目錄</summary>deliveries/{f.output.dir}</details>}</div>}
    {f.note && <small>{f.note}</small>}
    {evidence && <Modal title="提供本機驗證結果" close={()=>setEvidence(false)}>
      <form onSubmit={e=>{e.preventDefault();act("verify",String(new FormData(e.currentTarget).get("proof")));}}>
        <label>實際執行的步驟及結果<textarea required name="proof" maxLength={3000} rows={6}/></label>
        <small>紀錄會出現在此討論中，並傳給後續成員。請勿貼入金鑰或密碼。</small>
        <button className="primary" disabled={waiting}>交給測試人員</button>
      </form>
    </Modal>}
  </section>;
}
