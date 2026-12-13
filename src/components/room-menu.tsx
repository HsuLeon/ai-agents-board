"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Archive, Ellipsis, Link2, Pencil, Trash2 } from "lucide-react";
import type { RoomSummary } from "@/lib/chat";

export type RoomChoice = "rename" | "archive" | "delete";
export type ChooseRoom = (room:RoomSummary, choice:RoomChoice)=>void;

export function RoomMenu({room,disabled,choose}:{
  room:RoomSummary; disabled:boolean; choose:ChooseRoom;
}) {
  const [open,setOpen]=useState(false);
  const [notice,setNotice]=useState("");
  const trigger=useRef<HTMLButtonElement>(null);
  const menu=useRef<HTMLDivElement>(null);
  const shown=open && !disabled;
  const label=room.name+" 的更多操作";

  useLayoutEffect(()=>{
    if (!shown) {setOpen(false);return;}
    const anchor=trigger.current!, popup=menu.current!;
    const rect=anchor.getBoundingClientRect();
    const gap=6;
    const left=Math.min(window.innerWidth-popup.offsetWidth-gap,rect.right-popup.offsetWidth);
    const top=rect.bottom+gap+popup.offsetHeight<=window.innerHeight-gap
      ? rect.bottom+gap : rect.top-popup.offsetHeight-gap;
    popup.style.left=Math.max(gap,left)+"px";
    popup.style.top=Math.max(gap,top)+"px";
    popup.querySelector("button")?.focus({preventScroll:true});
    function outside(e:Event) {
      if (e.target===window) {setOpen(false);return;}
      if (!popup.contains(e.target as Node) && !anchor.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown",outside);
    document.addEventListener("focusin",outside);
    window.addEventListener("scroll",outside,true);
    window.addEventListener("resize",outside);
    return ()=>{
      document.removeEventListener("pointerdown",outside);
      document.removeEventListener("focusin",outside);
      window.removeEventListener("scroll",outside,true);
      window.removeEventListener("resize",outside);
    };
  },[shown]);

  function close() {
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  }
  function select(choice:RoomChoice) {
    close();
    choose(room,choice);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(new URL("/?room="+encodeURIComponent(room.id),location.origin).href);
      setNotice("已複製本機連結");
    } catch { setNotice("無法複製連結"); }
  }
  return <>
    <button className="room-more" ref={trigger} title="更多操作" aria-label={label}
      aria-expanded={shown} aria-haspopup="menu" disabled={disabled}
      onClick={()=>{setNotice("");setOpen(!shown);}}>
      <Ellipsis size={19}/>
    </button>
    {shown && <div className="room-menu" ref={menu} role="menu" aria-label={label}
      onKeyDown={e=>{
        if(e.key==="Escape"){e.stopPropagation();close();return;}
        if(!["ArrowDown","ArrowUp","Home","End"].includes(e.key)) return;
        e.preventDefault();
        const items=Array.from(e.currentTarget.querySelectorAll("button"));
        const i=items.indexOf(e.target as HTMLButtonElement);
        const next=e.key==="Home"?0:e.key==="End"?items.length-1:i+(e.key==="ArrowDown"?1:-1);
        items[(next+items.length)%items.length].focus();
      }}>
      <button role="menuitem" onClick={()=>select("rename")}><Pencil/>重新命名</button>
      <button role="menuitem" aria-label="複製連結" onClick={copy}><Link2/><span role="status">{notice||"複製連結"}</span></button>
      <button role="menuitem" onClick={()=>select("archive")}><Archive/>封存</button>
      <button role="menuitem" className="room-delete" onClick={()=>select("delete")}><Trash2/>刪除</button>
    </div>}
  </>;
}
