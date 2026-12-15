"use client";

import {readAnswer,type Progress} from "@/lib/reply-stream";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type SetStateAction } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Menu, X } from "lucide-react";
import { Dialogs, type DialogState } from "./chat-dialogs";
import { NavigationRail, sectionFor } from "./nav-link";
import { RoomConfirmation, type RoomOperation } from "./archive-manager";
import type { ChooseRoom } from "./room-menu";
import type { Discussion, Health, RoomSummary } from "@/lib/chat";

export async function api<T>(action: string, data: object = {}, signal?: AbortSignal, progress?:(event:Progress)=>void): Promise<T> {
  const res = await fetch("/api/chat", {method: "POST", headers: {"Content-Type": "application/json", "X-Board-Chat": "1",Accept:progress?"application/x-ndjson":"application/json"},
    body: JSON.stringify({action, ...data}), signal});
  if(progress&&res.ok&&res.headers.get("content-type")?.startsWith("application/x-ndjson"))return readAnswer<T>(res,progress);
  const result = await res.json().catch(() => null);
  if (!res.ok || !result) throw new Error(result?.error ?? "聊天室連線失敗，請重新整理。");
  return result;
}

function useWorkspaceState() {
  const path=usePathname();
  const router=useRouter();
  const listing=path!=="/";
  const [board, setBoard] = useState<Discussion>({rooms:[], archives:[], roomId:"", members:[], tasks:[], messages:[]});
  const {roomId} = board;
  const [health, setHealth] = useState<Health>({codex:false, claude:false, models:[]});
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<DialogState>();

  const [confirmation,confirm]=useState<{room:RoomSummary;beforeDelete:boolean}>();
  const choose:ChooseRoom=(room,choice)=>{
    setNav(false);
    if(choice==="rename") open({kind:"renameRoom",room});
    else confirm({room,beforeDelete:choice==="delete"});
  };

  const [busy, setBusy] = useState("");

  const loadVersion = useRef(0);
  const [nav,setNav]=useState(false);
  const [panel,setPanel]=useState(false);
  const [fold,setFold]=useState(false);
  const [drafts,setDrafts]=useState<Record<string,string>>({});
  const draft=drafts[roomId]??"";
  function setDraft(next:SetStateAction<string>) {
    setDrafts(prev=>({...prev,[roomId]:typeof next==="function"?next(prev[roomId]??""):next}));
  }

  async function load(id?: string, initial=false,projectId?:string):Promise<void> {
    const version = ++loadVersion.current;
    const data = await api<Discussion>("load", {roomId:id||undefined,projectId:id?undefined:projectId||board.project?.id||localStorage.getItem("board.project")||undefined,indexOnly:listing});
    if (version !== loadVersion.current) return;
    const viewingArchive = data.archives.some(r=>r.id===data.roomId);
    if (initial && viewingArchive) return load();
    setBoard(data);
    if(data.project)localStorage.setItem("board.project",data.project.id);
    const url = new URL(location.href);
    const person = data.members.find(m=>m.id===url.searchParams.get("agent"));
    if(!listing && person) {
      setDialog({kind:"member",agent:person});
      url.searchParams.delete("agent");
      window.history.replaceState(null,"",url);
    }
    if (!listing && !viewingArchive) {
      if (data.roomId) localStorage.setItem("board.room",data.roomId);
      else localStorage.removeItem("board.room");
    }
    setLoading(false);
  }
  const manageRoom:RoomOperation = async(action,selected)=>{
    if (action==="archiveRoom" && drafts[selected.id]) throw Error("這個討論串有未送出的草稿，請先送出或清空再封存。");
    const result=await api<{updatedAt?:string}>(action,{roomId:selected.id,updatedAt:selected.updatedAt,
      confirmId:action==="deleteArchive" ? selected.id : undefined});
    const leaving=action==="archiveRoom" && roomId===selected.id;
    if (leaving) window.history.replaceState(null,"","/");
    await load(leaving ? undefined : roomId);
    return result.updatedAt;
  };
  const healthVersion=useRef(0);
  async function refresh() {
    const version=++healthVersion.current;
    setChecking(true);
    try {
      const result=await api<Health>("health",{projectId:board.project?.id});
      if(version===healthVersion.current)setHealth(result);
    } catch (e) {
      if(version===healthVersion.current)setError((e as Error).message);
    } finally {
      if(version===healthVersion.current)setChecking(false);
    }
  }
  function open(state: DialogState) {
    setNav(false); setDialog(state);
  }
  async function changeRoom(id: string) {
    if (busy || loading) return;
    setNav(false); setError("");
    if (listing) {router.push("/?room="+id);return;}
    if (id === roomId) return;
    setLoading(true);
    try {await load(id); window.history.replaceState(null,"","/?room="+id);}
    catch(e) {setError((e as Error).message); setLoading(false);}
  }
  async function save(data: Record<string, unknown>) {
    const result = await api<{id:string}>(String(data.action), {roomId,projectId:board.project?.id, ...data});
    if(data.action==="member")void refresh();
    if (data.action === "room") await changeRoom(result.id);
    else await load(roomId);
    setDialog(undefined); setError("");
  }

  useEffect(()=>{
    setNav(false); setPanel(false); setDialog(undefined); confirm(undefined);
    setBusy(""); setError(""); setLoading(true);
    const urlRoom = new URL(location.href).searchParams.get("room");
    const project=new URL(location.href).searchParams.get("project");
    load(urlRoom || (listing||project?undefined:localStorage.getItem("board.room")) || undefined, !urlRoom,project||undefined)
      .catch(e=>{setError(e.message);setLoading(false);});
    return ()=>{loadVersion.current++;};
  },[path]);
  useEffect(()=>{
    setHealth({codex:false,claude:false,models:[]});
    if(board.project?.id)void refresh();
    return ()=>{healthVersion.current++;};
  },[board.project?.id]);
  useEffect(()=>{
    if(!Object.values(drafts).some(text=>text.trim()))return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[drafts]);
  return {board,setBoard,load,loading,error,setError,health,checking,refresh,manageRoom,choose,confirmation,cancelRoom:()=>confirm(undefined),open,dialog,
    closeDialog:()=>setDialog(undefined),save,changeRoom,nav,setNav,panel,setPanel,fold,setFold,
    busy,setBusy,draft,setDraft};
}

const Context=createContext<ReturnType<typeof useWorkspaceState>|null>(null);
export function useWorkspace() {
  const state=useContext(Context);
  if(!state) throw Error("找不到專案工作區");
  return state;
}

export function Workspace({children}:{children:ReactNode}) {
  const path=usePathname();
  const isChat=path==="/";
  const management=!isChat && path!=="/archives";
  const state=useWorkspaceState();
  const {board,health,checking,loading,nav,setNav,panel,setPanel,fold,open,dialog,busy}=state;
  const online=+health.codex + +health.claude + Number(health.hosts?.some(h=>h.models.length>0)??false);
  const {Icon,name,group}=sectionFor(path);
  function dismiss() {setNav(false);setPanel(false);}
  return <Context.Provider value={state}>
    <div className={"studio"+(nav?" show-nav":"")+(isChat && panel?" show-panel":"")+(!isChat||fold?" folded":"")}
      onKeyDown={e=>{if(e.key==="Escape") dismiss();}}>
      {(nav || panel) && <button className="shade" aria-label="關閉側欄" onClick={dismiss}/>}
      <NavigationRail projectId={board.project?.id} rooms={board.rooms} roomId={isChat?board.roomId:""} archives={board.archives.length}
        archived={isChat && board.archives.some(r=>r.id===board.roomId)}
        choose={state.choose} busy={!!busy} loading={loading} checking={checking} online={online} close={dismiss}
        create={()=>open({kind:"room"})} connect={()=>{open({kind:"health"});state.refresh();}} change={state.changeRoom}/>
      {management ? <main className="workspace-page" key={path}>
        <header className="topic workspace-bar">
          <button className="tool mobile" aria-label="開啟選單" onClick={()=>setNav(true)}><Menu size={19}/></button>
          <Icon size={20}/><span>{group}</span><span className="crumb-divider">/</span><strong>{name}</strong>
          <Link href="/"><ArrowLeft size={16}/>返回聊天室</Link>
        </header>
        <div className="workspace-body">
          {state.error && <div role="alert">{state.error}<button aria-label="關閉提醒" onClick={()=>state.setError("")}><X size={16}/></button></div>}
          {children}
        </div>
      </main> : children}
      {state.confirmation && <RoomConfirmation {...state.confirmation} close={state.cancelRoom} apply={state.manageRoom}/>}
      {dialog && <Dialogs state={dialog} health={health} members={board.members} close={state.closeDialog}
        save={state.save} refresh={state.refresh} checking={checking}/>}
    </div>
  </Context.Provider>;
}
