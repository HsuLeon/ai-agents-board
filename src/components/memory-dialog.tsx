import {useEffect,useState} from "react";
import type {Policy} from "@/lib/agent-memory";
import {sourceLabel} from "@/lib/chat";
import {activeMeeting} from "@/lib/meeting";
import {api,useWorkspace} from "./workspace";
import {Modal} from "./chat-dialogs";

type Memory={report:string;version?:string;notes:{name:string;text:string}[];
  messages:{id:number;source:string|null;body:string}[]};
export function MemoryDialog({close,sync}:{close:()=>void;sync:(id:string)=>void}){
  const {board,load}=useWorkspace();
  const {roomId,members,meeting:m,workspace}=board;
  const locked=!!(workspace?.restricted||workspace?.space?.local);
  const [profile,set]=useState<Policy>(()=>({...board.sharing!,...(locked?{mode:"local" as const}:{} )}));
  const [id,pick]=useState(members[0]?.id??"");
  const [loaded,show]=useState<{id:string;value:Memory}>();
  const data=loaded?.id===id?loaded.value:undefined;
  const [error,fail]=useState("");
  const [saving,wait]=useState(false);
  const [filter,search]=useState("");
  const agent=members.find(a=>a.id===id);
  const old=activeMeeting(m)?m.participants.find(p=>p.id===id):undefined;
  const entry=profile.entries.find(e=>e.id===id)??{id,pin:"",approved:""};
  const dirty=JSON.stringify(profile)!==JSON.stringify(board.sharing);
  const selected=profile.mode==="selected";
  function update(patch:Partial<typeof entry>){
    set({...profile,entries:[...profile.entries.filter(e=>e.id!==id),{...entry,...patch}]});
  }
  function append(text:string){
    const approved=[entry.approved,text].filter(Boolean).join("\n\n");
    if(approved.length>24000)return fail("交接文字超過 24,000 字，請先刪減。");
    update({approved});fail("");
  }
  useEffect(()=>{
    if(!id)return;
    const ctrl=new AbortController();
    show(undefined);fail("");search("");
    api<Memory>("memory",{roomId,agentId:id},ctrl.signal).then(result=>{
      if(!ctrl.signal.aborted)show({id,value:result});
    }).catch(e=>{if(!ctrl.signal.aborted)fail(e.message);});
    return ()=>ctrl.abort();
  },[id,roomId]);
  async function save(){
    if(saving)return;
    if(profile.mode==="full"&&!confirm("允許此串受邀雲端成員使用近期對話、需求、個人記憶、任務、工作區快照與原始碼，包含後續更新和派工？"))return;
    if(selected&&profile.rounds&&!confirm("自動討論會傳送需求、補充、提案、評論和投票，可能含其他成員引用的程式碼。確定授權？"))return;
    wait(true);fail("");
    try{
      await api("memory",{roomId,revision:profile.revision,sharing:profile});
      await load(roomId);close();
    }catch(e){fail((e as Error).message);}finally{wait(false);}
  }
  const matches=(v:string)=>v.toLowerCase().includes(filter.toLowerCase());
  return <Modal title="成員記憶與雲端分享" close={()=>{
    if(!saving&&(!dirty||confirm("放棄尚未儲存的變更？")))close();
  }}>
    <div className="space-body memory-panel">
      <small>本串的記憶依成員分開保存在本機。更換模型不會清空筆記。儲存設定不會呼叫模型，已送出的資料無法撤回。</small>
      <small>本機與信任區網的 Ollama 使用未加密 HTTP。啟用中的成員與模型來源如下。</small>
      <small>{members.filter(a=>a.status==="active").map(a=>a.name+" · "+sourceLabel(a)).join("、")}</small>
      <label>本討論串的雲端權限
        <select disabled={locked||saving} value={profile.mode} onChange={e=>set({...profile,mode:e.target.value as Policy["mode"]})}>
          <option value="local">禁止雲端 · 本機與信任區網 Ollama</option>
          <option value="selected">只分享核准文字</option>
          <option value="full">完整分享 · 含工作區原文與派工</option>
        </select>
      </label>
      {locked?<small>此工作區或討論串限定地端，無法放寬。</small>:selected?<div className="source-info">
        <small>直接提問只送出成員名稱、本次訊息（含貼上的內容）與該成員下方的核准文字。聊天紀錄、角色指示、筆記、任務和檔案不會自動附上。未讀資料請先用地端模型完成。</small>
        <label><input type="checkbox" checked={profile.rounds} onChange={e=>set({...profile,rounds:e.target.checked})}/> 另外允許雲端參與自動討論與主持人協調</label>
        {profile.rounds&&<small>會傳送需求、補充、與會名單、各輪發言、方案及表決。發言可能引用程式碼，請確認可分享。</small>}
      </div>:<small>{profile.mode==="full"?"受邀雲端成員可使用本串對話、需求、角色指示、個人記憶、工作區檔案和任務資料。":"本串不呼叫 ChatGPT 或 Claude。可隨時收緊設定，工作區原有地端限制仍優先。"}</small>}
      {agent&&<>
        <label>查看成員<select value={id} disabled={saving} onChange={e=>pick(e.target.value)}>
          {members.map(a=><option key={a.id} value={a.id}>{a.name} · {sourceLabel(a)}</option>)}
        </select></label>
        {old&&old.source!==sourceLabel(agent)&&<div className="source-info">
          <small>目前討論用的是 {old.source}。請先暫停並儲存分享設定，再確認交接。</small>
          <button className="outline" disabled={dirty||saving||m?.phase==="running"} onClick={()=>{sync(id);close();}}>沿用記憶並改用 {sourceLabel(agent)}</button>
        </div>}
        <label>{agent.name} 的長期重點 · 本機與完整分享模式使用
          <textarea rows={3} maxLength={12000} value={entry.pin} placeholder="例如保留 DX9、舊資產必須相容" onChange={e=>update({pin:e.target.value})}/>
        </label>
        {selected&&entry.pin&&<button className="outline" onClick={()=>append(entry.pin)}>把長期重點加入核准文字</button>}
        {selected&&<label>{agent.name} 的核准文字 · {entry.approved.length.toLocaleString()} / 24,000 字
          <textarea rows={5} maxLength={24000} value={entry.approved} placeholder="從下方挑選資料，或自行填寫。刪除敏感內容後再儲存，留空就只送本次問題。" onChange={e=>update({approved:e.target.value})}/>
          <small>這份文字是固定副本。更換模型後仍生效，日後新增的筆記不會自動加入。</small>
        </label>}
        {data?<div className="source-info">
          <strong>個人分析 · {data.notes.length} 段筆記{data.version?" · 快照 "+data.version.slice(0,10):""}</strong>
          <input placeholder="搜尋筆記與最近 30 則個人發言" value={filter} onChange={e=>search(e.target.value)}/>
          <div className="memory-list">
            {data.report&&<details><summary>就緒報告</summary><p>{data.report}</p>
              {selected&&<button className="outline" onClick={()=>append(data.report)}>加入核准文字</button>}</details>}
            {data.notes.filter(n=>matches(n.name+n.text)).map((n,i)=><details key={i}><summary>{n.name}</summary><p>{n.text}</p>
              {selected&&<button className="outline" onClick={()=>append(n.name+"\n"+n.text)}>加入核准文字</button>}</details>)}
            {data.messages.filter(v=>matches(v.body)).map(v=><details key={"m"+v.id}><summary>{v.source} · {v.body.slice(0,42)}…</summary><p>{v.body}</p>
              {selected&&<button className="outline" onClick={()=>append(v.body)}>加入核准文字</button>}</details>)}
            {!data.report&&!data.notes.length&&!data.messages.length&&<small>尚無分析紀錄。</small>}
          </div>
        </div>:!error&&<small>正在載入記憶…</small>}
      </>}
      {error&&<div role="alert">{error}</div>}
      <div className="space-actions"><button className="outline" disabled={saving} onClick={close}>取消</button>
        <button className="primary" disabled={saving} onClick={save}>{saving?"儲存中…":"儲存記憶與分享設定"}</button></div>
    </div>
  </Modal>;
}
