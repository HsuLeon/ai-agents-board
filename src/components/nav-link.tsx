"use client";
import {ProjectMenu} from "./project-menu";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Archive, BellRing, BookOpenCheck, Cable, ChevronDown, ClipboardCheck, GitBranch, Hash,
  Inbox, KanbanSquare, LayoutDashboard, ListChecks, MessageSquareText, Plus, Radar,
  Settings2, SquarePen, SquareTerminal, UsersRound, type LucideIcon
} from "lucide-react";
import { RoomMenu, type ChooseRoom } from "./room-menu";
import type { RoomSummary } from "@/lib/chat";

type Entry = readonly [string,string,LucideIcon];
const main:Entry[] = [
  ["/dashboard","總覽",LayoutDashboard], ["/board","任務看板",KanbanSquare],
  ["/agents","成員管理",UsersRound], ["/collaboration","協作設定",Settings2], ["/reports","驗測與驗收報告",ClipboardCheck]
];
const tracking:Entry[] = [
  ["/blocked","待處理事項",ListChecks], ["/questions","問題收件匣",Inbox]
];
const advanced:Entry[] = [
  ["/events","事件紀錄",BellRing], ["/orchestrator","任務調度",GitBranch],
  ["/watchdog","逾時監控",Radar], ["/worker","執行端主控台",SquareTerminal],
  ["/api-docs","API 文件",BookOpenCheck]
];
const archives:Entry=["/archives","封存管理",Archive];
function matches(path:string,href:string) {
  return path===href || path.startsWith(href+"/") || (href==="/board" && path.startsWith("/tasks/"));
}
export function sectionFor(path:string) {
  const [,name,Icon]=[...main,...tracking,...advanced,archives].find(([h])=>matches(path,h))??main[0];
  const group=advanced.some(([h])=>matches(path,h)) ? "進階工具" : tracking.some(([h])=>matches(path,h)) ? "協作追蹤" : "專案工作區";
  return {name,Icon,group};
}

type RailProps = {
  projectId?:string;
  rooms:RoomSummary[]; roomId:string; archives:number; archived:boolean; loading:boolean;
  busy:boolean; checking:boolean; online:number; close:()=>void;
  choose:ChooseRoom; create:()=>void; connect:()=>void; change:(id:string)=>void;
};
export function NavigationRail({projectId,rooms,roomId,archives:count,archived,loading,busy,checking,online,close,create,connect,change,choose}:RailProps) {
  const path=usePathname();
  const [expanded,setExpanded]=useState<string>();
  const activeGroup=sectionFor(path).group;
  const link=([href,title,Icon]:Entry)=>{
    const current=matches(path,href) || (href==="/archives" && archived);
    return <Link key={href} href={projectId&&["/agents","/board","/dashboard","/blocked","/questions","/reports","/watchdog","/worker","/orchestrator","/events"].includes(href)?href+"?project="+projectId:href} aria-current={current?"page":undefined} prefetch={false}
      className={href==="/archives"?"archive-nav":undefined}>
      <Icon/>{title}{href==="/archives" && <span>{count}</span>}
    </Link>;
  };
  function group(id:string,title:string,Icon:LucideIcon,items:Entry[]) {
    const open=expanded===undefined?activeGroup===title:expanded===title;
    return <div className="nav-group">
      <button className={activeGroup===title?"in-group":""} aria-expanded={open} aria-controls={id}
        onClick={()=>setExpanded(open?"":title)}>
        <Icon/>{title}<ChevronDown className="group-arrow"/>
      </button>
      <div hidden={!open} id={id}>{items.map(link)}</div>
    </div>;
  }
  return <aside className="rail" aria-label="專案側欄" onClickCapture={e=>{
    if ((e.target as Element).closest("a")) {
      if(busy) e.preventDefault();
      else { close(); setExpanded(undefined); }
    }
  }}>
    <Link className="logo" href="/" title="返回專案聊天室"><span><MessageSquareText size={22} strokeWidth={2.2}/></span>AI Agents Board</Link>
    <ProjectMenu disabled={loading||busy}/>
    <button className="new" onClick={create} disabled={busy || loading}><SquarePen size={17}/>新增討論串</button>
    <div className="rail-scroll">
      <nav aria-label="主選單">
        {main.map(link)}
        {group("follow-up","協作追蹤",Inbox,tracking)}
        {link(archives)}
        {group("more-tools","進階工具",Settings2,advanced)}
      </nav>
      <div className="rail-title">討論串<button className="tool" title="建立討論串" disabled={busy || loading} onClick={create}><Plus size={17}/></button></div>
      <div className="room-list">{!loading && !rooms.length && <small className="no-chats">尚無討論串</small>}
        {rooms.map(r=><div key={r.id} className={"room-row"+(r.id===roomId?" current":"")}>
          <button disabled={busy || loading} title={r.name}
            aria-current={r.id===roomId ? "page":undefined} onClick={()=>change(r.id)}>
            <Hash size={17}/><span>{r.name}</span>
          </button>
          <RoomMenu room={r} disabled={busy || loading} choose={choose}/>
        </div>)}
      </div>
    </div>
    <button className="connect" onClick={connect}><Cable size={18}/>模型連線<span><i className={online?"online":""}/>{checking?"…":online+" / 3"}</span></button>
  </aside>;
}
