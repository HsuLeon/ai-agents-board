"use client";

import {useState} from "react";
import {isActive,outcomes,positions,speaker,stages,type Coordination} from "@/lib/coordination";
import type {Message} from "@/lib/chat";
import {api,useWorkspace} from "./workspace";

export function CoordinationPanel({run:c,messages}:{run:Coordination;messages:Message[]}){
  const {load,setError}=useWorkspace();
  const [pending,setPending]=useState(false);
  const [note,setNote]=useState("");
  const [consent,allow]=useState(false);
  const current=c.members[speaker(c)-1];
  const paused=c.phase==="paused";
  const capped=current.provider!=="ollama"&&c.cloud>=c.limit;
  async function control(command:"pause"|"resume"|"extend"|"cancel"){
    setPending(true);setError("");
    try{
      await api("coordinate",{roomId:c.roomId,id:c.id,revision:c.revision,command,
        supplement:paused&&command!=="cancel"?note.trim():undefined,cloudConsent:consent});
      setNote("");allow(false);
      await load(c.roomId);
    }catch(e){setError((e as Error).message);}
    finally{setPending(false);}
  }
  return <section className="coordination" aria-label="協調進度">
    <div className="coord-head">
      <strong aria-live="polite">{c.members[0].name} 主持 · {isActive(c)?
        (paused?"已暫停 · ":"")+stages[c.stage]+" · "+current.name+
        (c.stage==="confirm"?"（已確認 "+c.checks.length+"/"+c.members.length+"）":""):
        c.phase==="done"?"已整理結論":"已停止"}</strong>
      <small>第 {c.round} 輪　地端 {c.local} 次 · 雲端 {c.cloud}/{c.limit}</small>
    </div>
    {c.stage!=="select"&&<p>參與成員　{c.members.map(m=>m.name).join("、")}</p>}
    {c.restricted&&<p>依分享設定，僅引用可分享的正式發言和核准文字，不含先前的個別問答。</p>}
    {c.investigation&&<div className="coord-entry">
      <b>{c.members[c.investigation.target-1].name} · {c.liveSearch?"來源程式碼":"快照文字"}唯讀檢索</b>
      {c.investigation.result?<details>
        <summary>已搜尋 {c.investigation.result.scanned} 份 · 略過 {c.investigation.result.skipped} 項
          {c.investigation.result.limited?" · 達上限，結果不完整":""} · 查看命中行與節錄</summary>
        <small>{new Date(c.investigation.result.time).toLocaleString()} · 此處只顯示節錄。{c.investigation.result.id?"完整結果請開啟「調查紀錄」。":"舊版僅保留部分命中。"}</small>
        {c.investigation.result.matches.map(m=><div key={m.term}>
          <b>{m.term}　{m.count} 行，列出 {m.lines.length} 行，未列 {m.count-m.lines.length} 行</b>
          {m.lines.map((line,i)=><p key={i}>{line.file} L{line.line}　<code>{line.text}</code></p>)}
        </div>)}
      </details>:<p>{c.phase==="running"?"檢索中":"未完成"} · {c.investigation.terms.join("、")}</p>}
    </div>}
    {c.stopReason&&<p>{c.stopReason}{c.rulings?.length?" · 已逐筆處理 "+c.rulings.length+" 筆異議":""}</p>}
    {!!c.rulings?.length&&<details>
      <summary>核對異議與主持人裁決（{c.rulings.length}）</summary>
      {c.rulings.map(r=>{
        const t=c.turns[r.turn-1];
        return <div key={r.turn} className="coord-entry">
          <b>第 {t.round} 輪 · {c.members[t.actor-1].name} · {positions[t.position!]}</b>
          <p>{t.text}</p>
          <p><b>{outcomes[r.action]}</b>　{r.reason}</p>
        </div>;
      })}
    </details>}
    {c.reading&&<details>
      <summary>共同閱讀紀錄 · 快照 {c.version?.slice(0,8)} · {c.reading.files} 份資料</summary>
      {c.reading.readers.map(r=><p key={r.id}>{c.members.find(a=>a.id===r.id)?.name}　有筆記 {r.count}/{c.reading?.total} 段 · {r.report?"有同版報告":"尚無同版報告"}</p>)}
      <small>僅列出快照前 40 段。筆記代表先前閱讀進度，未驗證目前磁碟內容。</small>
      <p>{c.reading.catalog.join("\n")}</p>
    </details>}
    {c.note&&<p role="status">{c.note}</p>}
    <details>
      <summary>查看{c.stage==="select"?"候選":"引用"}訊息（{c.sourceIds.length}）與協調紀錄（{c.turns.length}）</summary>
      {!!c.omitted.length&&<p>未參與　{c.omitted.join("、")}</p>}
      {messages.filter(m=>c.sourceIds.includes(m.id)).map(m=><details key={m.id}>
        <summary>{c.evidence?.includes(m.id)?"共同依據 · ":""}#{m.id} {m.author}　{m.body.slice(0,46)}{m.body.length>46?"…":""}</summary><p>{m.body}</p>
      </details>)}
      {c.notes.map((n,i)=><p key={i}>補充　{n}</p>)}
      {c.turns.map((t,i)=><div className="coord-entry" key={i}>
        <b>第 {t.round} 輪 · {c.members[t.actor-1].name} · {t.position?positions[t.position]:stages[t.stage]}</b>
        {!!t.evidence?.length&&<small>　依據 {t.evidence.map(id=>"#"+id).join("、")}</small>}
        {t.question&&<p>收到的問題　{t.question}</p>}<p>{t.text}</p>
        {t.requests?.map((q,j)=><p key={j}>→ {c.members[q.target-1].name}　{q.question}</p>)}
      </div>)}
    </details>
    {isActive(c)&&<>
      {paused&&c.notes.length<5&&<textarea value={note} maxLength={2000} onChange={e=>{setNote(e.target.value);allow(false);}}
        placeholder="可補充條件再繼續，將重新整理草案"/>}
      {paused&&c.shared&&!!note.trim()&&<label><input type="checkbox" checked={consent} onChange={e=>allow(e.target.checked)}/> 同意將這次補充分享給參與的雲端成員</label>}
      <div className="coord-actions">
        {paused?<button disabled={pending||capped&&c.limit>=500||c.shared&&!!note.trim()&&!consent} onClick={()=>control(capped?"extend":"resume")}>
          {capped?"增加 "+Math.min(10,500-c.limit)+" 次雲端額度並繼續":"繼續協調"}</button>:
          <button disabled={pending} onClick={()=>control("pause")}>暫停協調</button>}
        <button disabled={pending} onClick={()=>control("cancel")}>停止協調</button>
      </div>
    </>}
  </section>;
}
