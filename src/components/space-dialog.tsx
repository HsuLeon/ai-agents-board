import {useState} from "react";
import {FolderPlus, FileSearch, RefreshCw, Trash2, BookOpenCheck} from "lucide-react";
import {Modal} from "./chat-dialogs";
import {api,useWorkspace} from "./workspace";
import {available,sourceLabel} from "@/lib/chat";
import {activeMeeting,type Meeting} from "@/lib/meeting";
import {toolsFor} from "@/lib/dispatch";
import {depths,progress,readerLabel,reference,canRead,type Scope,type Space} from "@/lib/space";
import {attachText} from "@/lib/mentions";

const empty={path:"",write:false,local:true};
type Control=(cmd:string,text?:string)=>Promise<void>;
type Tab="scope"|"reports"|"changes";
export function Readiness({m,s,open}:{m:Meeting;s:Space;open:()=>void}){
  const p=m.prep!;
  const count=p.readers.filter(r=>r.report).length;
  return <div className="readiness">
    <button onClick={open}><BookOpenCheck size={15}/>準備報告 · {count}/{m.participants.length} 已就緒</button>
    <span>{s.files.length} 份 · {s.segments.length} 段</span>
    {m.stage==="prepare"&&p.readers.map((r,i)=><span key={i} title={r.error}>
      {m.participants[i].name} {r.report?"✓":r.error?"需處理":progress(s,r)+"/"+s.files.length}
      {!!r.started && Date.now()-r.updated>=m.settings.idle*60000 && " · 進度延遲"}
    </span>)}
  </div>;
}

function Reports({m,s,control,close,busy}:{m:Meeting;s:Space;control:Control;close:()=>void;busy:boolean}){
  const {board}=useWorkspace();
  const p=m.prep!;
  const [chosen,choose]=useState(0);
  const index=Math.min(chosen,p.readers.length-1);
  const r=p.readers[index],participant=m.participants[index];
  const member=board.members.find(a=>a.id===participant.id);
  const changed=member&&sourceLabel(member)!==participant.source;
  return <div className="reader-list">
    <p>版本 {p.version.slice(0,12)} · 成員必須逐段提交筆記與就緒報告。筆記可供核對，不代表內容一定正確。</p>
    {p.readers.map((reader,i)=><button key={m.participants[i].id} onClick={()=>choose(i)} aria-pressed={index===i}>
      <b>{m.participants[i].name}</b>
      <progress value={Object.keys(reader.notes).length} max={s.segments.length}/>
      <span>{progress(s,reader)}/{s.files.length} 份 · {Object.keys(reader.notes).length}/{s.segments.length} 段</span>
      <span>{readerLabel(reader)}</span>
    </button>)}
    <div className="source-info"><b>{participant.name} · {participant.source}</b>
      <small>更新於 {new Date(r.updated).toLocaleString("zh-TW")}</small>
      {r.active?.map(n=><small key={n}>正在閱讀　{reference(s,s.segments[n])}</small>)}
      {r.error&&<div role="alert">{r.error}</div>}
      {r.report&&<div className="report-text">{r.report}</div>}
      {m.phase==="paused"&&m.stage==="prepare"&&<div className="space-actions">
        {changed&&<button className="outline" disabled={busy} onClick={()=>{
          if(confirm("重新授權 "+member.name+" 使用 "+sourceLabel(member)+" 閱讀整份快照？先前筆記將重置。")){
            control("replaceModel",member.id);close();
          }
        }}>改用 {sourceLabel(member)} 重新閱讀</button>}
        {index>0&&m.participants.length>2&&<button className="outline" disabled={busy} onClick={()=>{
          if(confirm("確定排除 "+participant.name+"？本次討論將不再等待此成員，也不計入表決。")){
            control("exclude",participant.id);close();
          }
        }}>本次排除 {participant.name}</button>}
      </div>}
      <details><summary>逐段閱讀紀錄</summary>{s.segments.map(seg=><div key={seg.key} className="read-note">
        <b>{reference(s,seg)}</b><div>{r.notes[seg.key]??"尚未完成"}</div>
      </div>)}</details>
    </div>
  </div>;
}

export function SpaceDialog({initial,close,control,busy}:{initial:Tab;close:()=>void;control:Control;busy:boolean}){
  const {board,load,health,draft,setDraft}=useWorkspace();
  const {roomId,flow,meeting:m,workspace:info}=board;
  const s=info?.space;
  const [scope,setScope]=useState<Scope>(s?.scope??{roots:[empty],depth:"standard",keywords:"",exclude:[]});
  const [tab,select]=useState<Tab>(initial);
  const [preview,show]=useState<Space>();
  const [waiting,wait]=useState(false);
  const [error,fail]=useState("");
  const [query,search]=useState("");
  const [file,read]=useState<{name:string;text:string}>();
  const [writer,setWriter]=useState("");
  const [target,setTarget]=useState("");
  const [instruction,instruct]=useState("");
  const active=activeMeeting(m);
  const refresh=active&&m.stage==="prepare"&&["paused","prepared"].includes(m.phase);
  const locked=!!(flow&&!["done","cancelled"].includes(flow.phase)||active&&!refresh);
  const local=info?.restricted||s?.local;
  const writers=board.members.filter(a=>available(a,health)&&canRead(a)&&toolsFor(a.roles,a.capabilities).includes("write")&&(!local||a.provider==="ollama"));
  const actor=writers.find(a=>a.id===writer)??writers[0];
  const editable=!!s&&s.files.some(f=>f.editable);
  const canEdit=editable&&m?.phase==="approved"&&m.prep?.version===s?.version&&flow?.meetingId===m.id&&["ready","verify","done"].includes(flow.phase);
  const reports=m?.prep&&m.prep.version===s?.version;
  const dirty=JSON.stringify(scope)!==JSON.stringify(s?.scope);
  const shown=preview??(dirty?undefined:s);
  const matches=(v:string)=>v.toLowerCase().includes(query.toLowerCase());
  function change(patch:Partial<Scope>) {
    setScope({...scope,...patch});show(undefined);read(undefined);fail("");
  }
  function root(i:number,patch:Partial<typeof empty>){
    change({roots:scope.roots.map((r,k)=>i===k?{...r,...patch}:r),exclude:[]});
  }
  async function run(command:string,extra:object={}) {
    if(waiting)return;
    wait(true);fail("");
    const base={roomId,version:s?.version??"",revision:m?.revision,command,...extra};
    try {
      if(command==="preview"){
        const scan=await api<Space>("workspace",{...base,scope});
        show(scan);search("");read(undefined);
      }else if(command==="view"){
        const content=await api<{text:string}>("workspace",base);
        read({name:s!.files[(extra as {index:number}).index].name,...content});
      }else{
        await api("workspace",base);
        await load(roomId);
        if(command==="bind"||command==="detach")close();
        if(command==="suggest")instruct("");
      }
    }catch(e){fail((e as Error).message);}
    finally {wait(false);}
  }
  return <Modal title="專案工作區" close={waiting?()=>{}:close}>
    <div className="space-body">
      <div className="space-tabs">{([["scope","資料來源"],["reports","準備報告"],["changes","修改與還原"]] as const).map(([key,title])=>
        <button key={key} disabled={waiting||key==="reports"&&!reports} aria-pressed={tab===key}
          onClick={()=>{select(key);fail("");read(undefined);}}>{title}</button>)}</div>
      {error&&<div role="alert">{error}</div>}
      {info?.restricted&&<small>本串曾使用地端限定資料，後續只允許地端模型。需要雲端成員時請另開討論串。</small>}
      {tab==="reports"&&reports&&s&&m&&<Reports m={m} s={s} control={control} close={close} busy={busy}/>}
      {tab==="scope"&&<>
        <small>授權範圍限此討論串。貼入本機資料夾或檔案的完整路徑，每列一個。掃描與預覽不會呼叫模型。</small>
        <fieldset disabled={waiting||locked} className="scope-editor">
          {scope.roots.map((r,i)=><div className="source-row" key={i}>
            <div><input aria-label={"來源 "+(i+1)} value={r.path} placeholder="例如 D:\Projects\MyApp 或 D:\Specs\需求.pdf"
              onChange={e=>root(i,{path:e.target.value})}/>
              <button className="tool" title="移除來源" disabled={scope.roots.length===1}
                onClick={()=>change({roots:scope.roots.filter((_,j)=>j!==i),exclude:[]})}><Trash2 size={16}/></button></div>
            <label><input type="checkbox" checked={r.local} onChange={e=>root(i,{local:e.target.checked})}/>僅限地端</label>
            <label><input type="checkbox" checked={r.write} onChange={e=>root(i,{write:e.target.checked})}/>允許核准後修改</label>
          </div>)}
          <button className="outline" disabled={scope.roots.length>=12} onClick={()=>change({roots:[...scope.roots,empty]})}><FolderPlus size={16}/>加入來源</button>
          <div className="pair">
            <label>調查深度<select value={scope.depth} onChange={e=>change({depth:e.target.value as Scope["depth"]})}>
              {Object.entries(depths).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
            <label>優先納入的路徑關鍵字<input value={scope.keywords} placeholder="例如 login、tests" onChange={e=>change({keywords:e.target.value.replaceAll("、",",")})}/></label>
          </div>
          <small>{{quick:"說明文件與常見入口檔。",standard:"入口檔與前兩層檔案，略過一般測試路徑和鎖定檔。",deep:"遞迴閱讀，略過常見產生檔。",full:"全部符合格式的檔案。"}[scope.depth]}
            明確指定的檔案與關鍵字優先納入。略過隱藏、機密、相依目錄和連結。支援 UTF-8、PDF 文字層、DOCX 與 XLSX 文字。</small>
          <small>{scope.roots.some(r=>r.local)||info?.restricted?"只要一個來源限地端，全組資料都限地端。使用後該串持續限地端。":"允許分享給你選定的雲端成員。請逐項核對檔案，機密篩選無法涵蓋所有情況。"}</small>
          {!!scope.exclude.length&&<button className="outline" onClick={()=>change({exclude:[]})}>清除手動排除（{scope.exclude.length}）</button>}
          <button className="outline" disabled={scope.roots.some(r=>!r.path.trim())} onClick={()=>run("preview")}><RefreshCw size={15}/>{waiting?"處理中…":s?"重新掃描":"掃描並預覽"}</button>
        </fieldset>
        {dirty&&s&&!preview&&<small>來源設定尚未套用，請重新掃描並確認。關閉視窗會保留原快照。</small>}
        {locked&&<small>進行中無法變更來源。可先暫停會前準備，或結束討論與派工。</small>}
        {shown&&<div className="source-info">
          <strong>{preview?"待確認快照":"目前快照"} · {shown.files.length} 份檔案 · {shown.batches.length} 批 · {shown.version.slice(0,12)}</strong>
          {(shown.local||info?.restricted)&&board.members.some(a=>a.status==="active"&&a.provider!=="ollama")&&
            <small className="local-warning">僅限地端，{board.members.filter(a=>a.status==="active"&&a.provider!=="ollama").map(a=>a.name).join("、")} 無法讀取或參與本串派工。{!info?.restricted&&"若要邀請他們，請先確認所有資料都可分享，再取消各來源的地端限制並重新掃描。"}</small>}
          <small>每位預計 {shown.batches.length+1} 次模型呼叫，含就緒報告。快照與筆記儲存在本機 SQLite。</small>
          {!!shown.errors.length&&<div className="error-list">有 {shown.errors.length} 個來源無法讀取。請檢查權限、格式、大小或文字層，或明確排除後重新掃描。
            {shown.errors.map((v,i)=><div key={i}>{v}</div>)}
            <button className="outline" onClick={()=>change({exclude:[...scope.exclude,...shown.errors]})}>排除以上錯誤項目</button></div>}
          <input aria-label="篩選清單" placeholder="依檔名或路徑篩選" value={query} onChange={e=>search(e.target.value)}/>
          <div className="source-list">{shown.files.map((f,i)=>matches(f.name)&&<div key={f.name}>
            <span title={f.hash}>{f.name}<small>{f.lines} 行 · {f.editable?"可提修改":"唯讀"} · {f.hash.slice(0,10)}</small></span>
            {!preview&&<button title="查看快照" onClick={()=>run("view",{index:i})}><FileSearch size={16}/>檢視</button>}
            {!locked&&<button onClick={()=>change({exclude:[...new Set([...scope.exclude,f.name])]})}>排除</button>}
          </div>)}</div>
          <details><summary>略過 {shown.omitted.length} 項</summary><div className="source-list">{shown.omitted.filter(matches).map((v,i)=><div key={i}>{v}</div>)}</div></details>
          {file&&<div><strong>{file.name}</strong><pre>{file.text.split("\n").map((v,i)=>(i+1)+"　"+v).join("\n")}</pre>
            <button className="outline" onClick={()=>read(undefined)}>收起</button>
            {!active&&!local&&<button className="outline" onClick={()=>{
              const value=attachText(draft,file.name,file.text);
              if(value.length>16000)return fail("超過訊息上限，請改用團隊討論。");
              setDraft(value);close();
            }}>加入聊天草稿</button>}</div>}
        </div>}
        <div className="space-actions">
          {s&&!locked&&!active&&<button className="outline" disabled={waiting} onClick={()=>{
            if(confirm("解除工作區會移除本串快照，保留聊天與修改紀錄，不影響原檔。"))run("detach");
          }}>解除綁定</button>}
          {preview&&<button className="primary" disabled={waiting||!preview.files.length||!!preview.errors.length||locked}
            onClick={()=>run("bind",{scope,expected:preview.version})}>確認並綁定快照</button>}
        </div>
      </>}
      {tab==="changes"&&<>
        <p>僅限這次核准後的工作區。勾選允許修改的來源，完成團隊討論與派工審查後，可逐檔請成員提出修訂。寫入前會比對原檔並保存還原內容。</p>
        {canEdit&&s&&<div className="source-info">
          <label>提出修訂的成員<select value={actor?.id??""} onChange={e=>setWriter(e.target.value)}>
            {writers.map(a=><option key={a.id} value={a.id}>{a.name} · {sourceLabel(a)}</option>)}</select></label>
          <label>指定檔案<select value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">請選擇</option>{s.files.map((f,i)=>f.editable&&<option key={i} value={i}>{f.name}</option>)}</select></label>
          <label>調整內容<textarea rows={3} value={instruction} maxLength={3000} onChange={e=>instruct(e.target.value)}/></label>
          <small>將傳送核准需求與所選檔案給此模型，使用一次額度。單檔上限 24,000 字。</small>
          <button className="primary" disabled={waiting||!actor||!target||!instruction.trim()} onClick={()=>run("suggest",{agent:actor.id,source:sourceLabel(actor),index:Number(target),instruction})}>{waiting?"處理中…":"產生修改預覽"}</button>
        </div>}
        {info?.changes.map(c=><div className="source-info" key={c.id}>
          <strong>{c.agentName} · {c.changes[0].name} · {c.reverted?"已還原":c.applied?"已套用":"待核准"}</strong>
          <pre>{c.changes[0].diff}</pre>
          {!c.reverted&&<div className="space-actions">
            {!c.applied&&<button className="outline" disabled={waiting} onClick={()=>run("discard",{id:c.id})}>捨棄建議</button>}
            <button className="primary" disabled={waiting||active||!s||!c.applied&&c.version!==s.version} onClick={()=>{
              if(confirm("確認"+(c.applied?"還原":"套用修改至")+"原始檔 "+c.changes[0].name+"？"))run(c.applied?"restore":"apply",{id:c.id});
            }}>{c.applied?"還原原檔":"核准並寫入"}</button>
          </div>}
        </div>)}
      </>}
    </div>
  </Modal>;
}
