import { useState } from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, Hash, Menu, Search, Trash2, X } from "lucide-react";
import type { RoomSummary } from "@/lib/chat";
import { Modal } from "./chat-dialogs";

type Operation = "archiveRoom" | "restoreRoom" | "deleteArchive";
export type RoomOperation = (action:Operation,room:RoomSummary) => Promise<string|void>;

export function RoomConfirmation({room,remove=false,beforeDelete=false,close,apply}:{
  room:RoomSummary; remove?:boolean; beforeDelete?:boolean; close:()=>void; apply:RoomOperation;
}) {
  const [archived,setArchived]=useState<RoomSummary>();
  const deleting=remove || !!archived;
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  return <Modal key={deleting?"delete":"archive"} title={deleting ? "永久刪除此討論串？" : beforeDelete ? "刪除前先封存" : "封存此討論串？"} close={()=>{if(!pending) close();}}>
    <div className="room-confirm">
      <strong>{room.name}</strong>
      <small>{room._count.messages} 則訊息 · {room._count.tasks} 項關聯任務</small>
      <p>{deleting
        ? "這個討論串、所有訊息、工作區快照及還原備份都會永久刪除，無法復原。看板任務、原始專案檔案與交付檔案會保留。"
        : beforeDelete ? "系統會先封存此討論串，下一步再確認是否永久刪除。若在下一步取消，可到「封存管理」還原。"
        : "封存後將從日常清單移除，保留全部訊息。日後可在「封存管理」查看或還原。"}</p>
      {error && <div role="alert">{error}</div>}
      <footer>
        <button className="outline" disabled={pending} onClick={close}>取消</button>
        <button className={deleting ? "primary erase" : "primary"} disabled={pending} onClick={async()=>{
          setPending(true);
          setError("");
          try {
            const updatedAt=await apply(deleting ? "deleteArchive" : "archiveRoom",archived ?? room);
            if (beforeDelete && !deleting && updatedAt) {
              setArchived({...room,updatedAt});
              setPending(false);
            } else close();
          }
          catch (e) { setError((e as Error).message); setPending(false); }
        }}>{pending ? "處理中…" : deleting ? "永久刪除" : beforeDelete ? "封存並繼續" : "確認封存"}</button>
      </footer>
    </div>
  </Modal>;
}

export function ArchiveManager({rooms,loading,error,openNav,apply}:{
  rooms:RoomSummary[]; loading:boolean; error:string; openNav:()=>void; apply:RoomOperation;
}) {
  const [query,setQuery] = useState("");
  const [selected,setSelected] = useState<RoomSummary>();
  const [pending,setPending] = useState(false);
  const [notice,setNotice] = useState("");
  const [failure,setFailure] = useState("");
  const results = rooms.filter(r=>r.name.toLowerCase().includes(query.trim().toLowerCase()));
  const update:RoomOperation = async(action,room)=>{
    setNotice(""); setFailure(""); setPending(true);
    try {
      await apply(action,room);
      setNotice((action==="restoreRoom" ? "已還原" : "已刪除")+"「"+room.name+"」");
    } finally { setPending(false); }
  };
  return <main className="archive-manager">
    <header className="topic">
      <button className="mobile tool" aria-label="開啟選單" onClick={openNav}><Menu size={19}/></button>
      <Archive size={20}/><h1>封存管理</h1>
      <Link href="/">返回聊天室</Link>
    </header>
    <section>
      <div className="archive-heading">
        <h2>已封存的討論串 <span>{rooms.length}</span></h2>
        <label><Search size={16}/><input aria-label="搜尋封存討論" type="search" placeholder="搜尋討論串名稱" value={query} onChange={e=>setQuery(e.target.value)}/>
          {query && <button aria-label="清除搜尋" onClick={()=>setQuery("")}><X size={15}/></button>}
        </label>
      </div>
      {notice && <div className="archive-notice" role="status">{notice}</div>}
      {(error || failure) && <div role="alert">{error || failure}</div>}
      {loading ? <p>載入中…</p> : results.length ? <ul>{results.map(room=>
        <li key={room.id}>
          <Link href={"/?room="+room.id} title="唯讀查看">
            <span className="archive-symbol"><Hash size={19}/></span>
            <div><strong>{room.name}</strong><small>{room._count.messages} 則訊息 · {room._count.tasks} 項任務 · {new Date(room.updatedAt).toLocaleString("zh-TW",{dateStyle:"medium",timeStyle:"short"})} 封存</small></div>
          </Link>
          <div className="archive-tools">
            <Link href={"/?room="+room.id}>查看</Link>
            <button disabled={pending} onClick={()=>update("restoreRoom",room).catch(e=>setFailure(e.message))}><ArchiveRestore size={16}/>還原</button>
            <button className="remove-room" disabled={pending} onClick={()=>setSelected(room)}><Trash2 size={16}/>刪除</button>
          </div>
        </li>
      )}</ul> : <div className="archive-empty">
        <Archive size={34}/><strong>{rooms.length ? "找不到符合的討論串" : "尚無封存的討論串"}</strong>
        <small>{rooms.length ? "請換個關鍵字搜尋。" : "在討論串標題旁按封存，日後就能在這裡查看。"}</small>
      </div>}
    </section>
    {selected && <RoomConfirmation room={selected} remove close={()=>setSelected(undefined)} apply={update}/>}
  </main>;
}
