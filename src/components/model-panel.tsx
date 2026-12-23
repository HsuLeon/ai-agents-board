"use client";
import {useState,useRef} from "react";
import {Modal} from "./chat-dialogs";
import {api,useWorkspace} from "./workspace";
import type {Discussion} from "@/lib/chat";

type Report=Pick<Discussion,"usage"|"running">;
const seconds=(n:number)=>Math.max(0,Math.round(n/1000))+" 秒";
export function ModelPanel(){
  const {board}=useWorkspace();
  const generation=useRef(0);
  const [report,setReport]=useState<Report>();
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);
  const last=board.usage?.[0];
  async function refresh(){
    wait(true);fail("");
    const id=++generation.current;
    try{const next=await api<Report>("modelReport",{roomId:board.roomId});if(id===generation.current)setReport(next);}
    catch(e){fail((e as Error).message);}
    finally{wait(false);}
  }
  const now=Date.now();
  return <>
    <button onClick={()=>{setReport(board);void refresh();}}>模型紀錄{last?.cuts.length?" · 已裁切":""}{last?.masked?" · 已遮蔽":""}</button>
    {report&&<Modal title="本串 Ollama 模型紀錄" close={()=>{generation.current++;setReport(undefined);}}>
      <div className="inquiries">
        <div>最近 60 次呼叫 · 僅保存用量與狀態，不保存提示詞
          <button type="button" disabled={busy} onClick={refresh}>更新狀態</button>
        </div>
        {error&&<p role="alert">{error}</p>}
        {report.running?.map((a,i)=><p key={i}>{a.agent} · {a.retry?"重試 · ":""}
          {{waiting:"等待首次輸出",thinking:"思考中",writing:"生成中"}[a.stage]} · 已用 {seconds(now-a.started)}
          {a.stage!=="waiting"&&" · 最後活動 "+seconds(now-a.last)+"前"}</p>)}
        {!report.usage?.length&&!report.running?.length&&<p>尚無紀錄。下一次使用 Ollama 後，這裡會顯示估算和實際用量。</p>}
        <section>{report.usage?.map((r,i)=><article key={i}>
          <strong>{r.agent} · {r.purpose} · {r.retry?"重試 · ":""}{r.result}</strong>
          <p>{new Date(r.at).toLocaleString("zh-TW")} · {r.model} · {seconds(r.ms)}</p>
          <p>上下文 {r.context??"沿用主機"} · 預估輸入 {r.estimated}{r.reserve?" · 預留輸出 "+r.reserve:""}</p>
          <p>實際輸入 {r.input??"未回報"} · 輸出 {r.output??"未回報"} tokens</p>
          {!!r.cuts.length&&<p>本次裁切 {r.cuts.join("、")}。原始資料與記憶仍保留。</p>}
          {!!r.masked&&<p>已遮蔽疑似憑證，未傳送命中的原文。</p>}
        </article>)}</section>
      </div>
    </Modal>}
  </>;
}
