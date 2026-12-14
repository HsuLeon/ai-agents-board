import { useEffect, useRef, useState, type ReactNode } from "react";
import { ModelPicker, ToolSettings } from "./model-settings";
import { Check, Cloud, Cpu, RefreshCw, X } from "lucide-react";
import { sources, type Health, type Member, type RoomSummary, type Source } from "@/lib/chat";
import { roleLabels as roles } from "@/lib/ui-text";


export type DialogState = {kind: "room" | "health"} | {kind:"renameRoom";room:RoomSummary} | {kind: "member"; agent?: Member} | {kind: "task"; body?: string; owner?: string};
export type Save = (data: Record<string,unknown>) => Promise<void>;

export function Modal({title, close, children}: {title: string; close: () => void; children: ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={ref} onCancel={e=>{e.preventDefault();close();}} onClick={e => {if (e.target === ref.current) close();}}>
    <div className="modal-inner">
      <header><h2>{title}</h2><button className="tool" onClick={close} aria-label="關閉"><X size={19}/></button></header>
      {children}
    </div>
  </dialog>;
}

export function Dialogs({state, health, members, close, save, refresh, checking}: {
  state: DialogState; health: Health; members: Member[]; close: () => void; save: Save;
  refresh: () => void; checking: boolean;
}) {
  const agent = state.kind === "member" ? state.agent : undefined;
  const [selectedRoles,setRoles]=useState<string[]>(agent?.roles??["engineer"]);
  const [provider, setProvider] = useState<Source>(agent?.provider ?? "ollama");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [hostInput, setHostInput] = useState<string>();
  const [savedHost, setSavedHost] = useState(false);
  const active = members.filter(m => m.status === "active");
  const [owner, setOwner] = useState((state.kind === "task" && active.find(m => m.id === state.owner)) || active[0]);
  const help = {
    codex: health.codex ? "已透過 ChatGPT 登入 Codex" : "請在終端機執行 codex login",
    claude: health.claude ? "已透過 Claude 帳戶登入" : 'PowerShell 指令：& "$HOME\\.local\\bin\\claude.exe" auth login',
    ollama: checking ? "正在檢查 Ollama 主機…" : (health.ollamaHost ?? "127.0.0.1") + " · " +
      (health.ollamaReachable ? health.models.length ? "已安裝 " + health.models.length + " 個模型" : "已連線，尚無可用模型" : "無法連線，請檢查「模型連線」設定")
  };
  const rename = state.kind==="renameRoom" ? state.room : undefined;
  const title = rename ? "重新命名討論串" : state.kind === "room" ? "新增討論串" : state.kind === "health" ? "模型連線" :
    state.kind === "task" ? "建立任務" : agent ? "編輯成員" : "新增成員";
  return <Modal title={title} close={close}>
    {state.kind === "health" ? <>
      {(Object.keys(sources) as Source[]).map(key =>
        <div className="service" key={key}>{key === "ollama" ? <Cpu/> : <Cloud/>}
          <div><b>{sources[key]}{key === "codex" ? " · Codex" : key === "claude" ? " Code" : ""}</b><small>{help[key]}</small></div>
          <i className={(key === "ollama" ? health.ollamaReachable : health[key]) ? "online" : ""}/>
        </div>)}
      <form onSubmit={async e => {
        e.preventDefault();
        setSaving(true);
        setError("");
        setSavedHost(false);
        try {
          await save({action:"configureOllama", host:hostInput ?? health.ollamaHost ?? ""});
          setHostInput(undefined);
          setSavedHost(true);
        } catch (e) { setError((e as Error).message); }
        finally { setSaving(false); }
      }}>
        <label>Ollama 主機 IP
          <input value={hostInput ?? health.ollamaHost ?? "127.0.0.1"} maxLength={15}
            placeholder="例如 192.168.1.50" onChange={e=>{setHostInput(e.target.value);setSavedHost(false);}}/>
          <small>輸入 Mac mini 的區網 IPv4。本機請填 127.0.0.1。此設定套用到所有 Ollama 成員，使用 11434 埠。</small>
        </label>
        {error && <p role="alert">{error}</p>}
        {savedHost && <p role="status">已儲存主機並更新模型清單。</p>}
        <button className="primary" disabled={saving || checking}>{saving ? "驗證連線中…" : "測試連線並儲存"}</button>
      </form>
      <p>訂閱由本機官方 CLI 登入，使用量依個人方案計算。網站不需要你的密碼或 API 金鑰。</p>
      <button className="primary" onClick={refresh} disabled={checking || saving}><RefreshCw size={16}/>{checking ? "檢查中…" : "重新檢查"}</button>
    </> : <form onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const fields = Object.fromEntries(form);
      setSaving(true);
      try {
        await save({...fields, action: state.kind, ...(rename ? {roomId:rename.id,updatedAt:rename.updatedAt} : {}), ...(state.kind === "member" ? {id: agent?.id, roles: form.getAll("roles"), tools:form.getAll("tools")} : {})});
      } catch(e) { setError((e as Error).message); }
      finally { setSaving(false); }
    }}>
      {(state.kind === "room" || rename) && <label>討論串名稱<input autoFocus name="name" defaultValue={rename?.name} required maxLength={60} placeholder="例如：會員登入功能"/></label>}
      {state.kind === "member" && <>
        <div className="pair">
          <label>名稱<input name="name" defaultValue={agent?.name} required maxLength={50}/></label>
          <label>狀態<select name="status" defaultValue={agent?.status}>
            <option value="active">啟用</option><option value="paused">暫停</option><option value="disabled">停用</option>
          </select></label>
        </div>
        <fieldset><legend>角色（可複選）</legend>
          {Object.entries(roles).map(([key, label]) => <label key={key}>
            <input type="checkbox" name="roles" value={key} checked={selectedRoles.includes(key)} onChange={e=>setRoles(e.target.checked?[...selectedRoles,key]:selectedRoles.filter(r=>r!==key))}/>{label}
          </label>)}
        </fieldset>
        <label>模型來源<select name="provider" value={provider} onChange={e => setProvider(e.target.value as Source)}>
          <option value="ollama">Ollama · 地端模型</option>
          <option value="codex">ChatGPT 訂閱 · Codex</option>
          <option value="claude">Claude 訂閱 · Claude Code</option>
        </select><small>{help[provider]}</small></label>
        {agent&&<small>模型設定套用到所有討論串。本串會沿用個人記憶和已讀進度，其他進行中的討論請到「成員記憶」確認交接。執行中請先暫停。</small>}
        {provider!=="ollama"&&<small>儲存不會傳送資料。請在聊天室「成員記憶」確認雲端分享範圍。</small>}
        <label key={provider}>模型
          <ModelPicker provider={provider} current={agent?.provider===provider ? agent.model : undefined} local={health.models}/>
        </label>
        <ToolSettings caps={agent?.capabilities??[]} roles={selectedRoles}/>
        <label>角色指示<textarea rows={3} name="notes" maxLength={2000} defaultValue={agent?.notes} placeholder="例如：將需求拆成前後端任務，列出驗收條件。"/></label>
      </>}
      {state.kind === "task" && <>
        <label>任務名稱<input name="title" required maxLength={150} defaultValue={state.body?.split("\n")[0].replace(/^#+\s*/, "").slice(0,65)}/></label>
        <div className="pair">
          <label>負責人<select required name="agentId" value={owner?.id} onChange={e => setOwner(active.find(m => m.id === e.target.value)!)}>
            {active.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select></label>
          <label>負責角色<select name="role" key={owner?.id} required>
            {owner?.roles.map(role => <option key={role} value={role}>{roles[role]}</option>)}
          </select></label>
        </div>
        <label>目標與說明<textarea name="goal" required rows={5} maxLength={32000} defaultValue={state.body?.slice(0,32000)}/></label>
        <label>驗收條件<textarea name="criteria" rows={2} maxLength={2000} placeholder="每行一項"/></label>
        <small>任務會同步到看板。建立任務不會自動執行程式。</small>
      </>}
      {error && <div role="alert">{error}</div>}
      <footer><button type="button" className="outline" onClick={close}>取消</button>
        <button disabled={saving} className="primary"><Check size={16}/>{rename ? "儲存名稱" : state.kind === "member" ? "儲存設定" : title}</button>
      </footer>
    </form>}
  </Modal>;
}
