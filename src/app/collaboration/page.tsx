"use client";

import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/workspace";
import { estimateBudget, defaults, modes, preferences, settingsKey, settingsSchema, type Settings } from "@/lib/meeting";

export default function Collaboration() {
  const {board}=useWorkspace();
  const [s,set]=useState(defaults);
  const [status,notify]=useState("");
  useEffect(()=>set(preferences()),[]);
  function change(values:Partial<Settings>) {set({...s,...values});notify("");}
  const hosts=board.members.filter(m=>m.status==="active" && m.roles.includes("pm"));
  const count=board.members.filter(m=>m.status==="active").length;
  const cloudCount=board.members.filter(m=>m.status==="active"&&m.provider!=="ollama").length;
  const host=hosts.find(m=>m.id===s.host)??hosts[0];
  const estimate=estimateBudget(s,count,0,cloudCount,host?.provider!=="ollama"&&!!host);
  return <div className="stack">
    <div className="page-heading"><div><h1>協作設定</h1>
      <p>設定儲存在此瀏覽器，套用於下次啟動的討論與派工。</p></div></div>
    <form className="form panel" onSubmit={e=>{
      e.preventDefault();
      if(!settingsSchema.safeParse(s).success) return notify("請確認最少輪數不超過最多輪數。");
      try {localStorage.setItem(settingsKey,JSON.stringify(s));notify("已儲存協作設定。");}
      catch {notify("無法儲存，請檢查瀏覽器的儲存權限。");}
    }}>
      <label><input type="checkbox" checked={s.autoBudget} onChange={e=>change({autoBudget:e.target.checked})}/> 依實際參與人數、閱讀批次與討論輪數自動設定上限</label>
      {s.autoBudget&&<small>全隊共用，雲端閱讀和雲端討論各自至少 40 次、最多 5,000 次。{cloudCount>0&&<>目前有 {cloudCount} 位雲端成員，雲端討論上限預估為 {estimate.calls} 次。</>}發起時可查看與調整。</small>}
      <div className="grid-two">
        <label className="field">預設模式<select value={s.mode} onChange={e=>change({mode:e.target.value as Settings["mode"]})}>
          {Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field">討論主持人<select value={s.host} onChange={e=>change({host:e.target.value})}>
          <option value="">第一位可用的專案經理</option>
          {hosts.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        {([["min","最少討論輪數",2,5],["max","最多討論輪數",2,8],["target","期望全體同意的方案數",2,3],
          ["readingLimit","雲端閱讀呼叫上限（含就緒報告）",1,5000],["calls","雲端討論呼叫上限",5,5000],["retries","會前準備失敗重試次數",0,3],["idle","準備無進度提醒（分鐘）",1,60],["repairs","派工後自動修正上限",0,5]] as const).map(([key,label,min,max])=>
          s.autoBudget&&(key==="calls"||key==="readingLimit")?null:<label className="field" key={key}>{label}<input required type="number" min={min} max={max}
            value={s[key]} onChange={e=>change({[key]:Number(e.target.value)})}/></label>)}
      </div>
      <label><input type="checkbox" checked={s.manual} onChange={e=>change({manual:e.target.checked})}/> 全員準備完成後，等我確認再開始討論</label>
      <small>地端 Ollama 閱讀、就緒報告與正式討論不限呼叫次數，仍限制討論輪數與失敗重試。雲端閱讀含報告與重試，和雲端討論分開計算。</small>
      <div className="actions"><button className="button primary" type="submit">儲存設定</button>
        <button type="button" className="button" onClick={()=>{set(defaults);notify("請儲存以套用預設值。");}}>還原預設值</button>
        <span role="status">{status}</span></div>
    </form>
    <section className="panel stack"><h2>討論與決策規則</h2>
      <p>第一輪獨立提案，第二輪交叉評論，第三輪起回應質疑。成員可提出異議，只有同一版本獲得全數同意才標示為共識。</p>
      <p>可隨時補充需求。為避免沿用過期結論，補充後會重新提案及表決，保留過往發言及累計呼叫次數。</p>
      <p>開發前必須由你確認。備案只做紀錄，若需要切換，請重新核准派工。</p>
    </section>
  </div>;
}
