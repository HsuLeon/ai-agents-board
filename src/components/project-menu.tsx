"use client";
import {useState} from "react";
import {FolderCog,Plus} from "lucide-react";
import {api,useWorkspace} from "./workspace";
import {Modal} from "./chat-dialogs";
import type {ProjectSummary} from "@/lib/chat";
export function ProjectMenu({disabled}:{disabled:boolean}){
 const {board}=useWorkspace(),p=board.project;
 const [mode,set]=useState<"new"|"save">(),[error,fail]=useState(""),[waiting,wait]=useState(false);
 const projects=board.projects??[];
 if(!p)return null;
 const go=(id?:string)=>{localStorage.removeItem("board.room");localStorage.removeItem("board.project");location.assign(id?"/?project="+id:"/")};
 async function run(command:string,target:ProjectSummary,form?:FormData){
  if(command==="delete"&&prompt("永久刪除專案的成員、討論、記憶與任務。請輸入完整名稱確認。")!==target.name)return;
  if(command==="archive"&&!confirm("封存此專案與所有討論？可在專案設定還原。"))return;
  wait(true);fail("");
  try{
   const data=await api<{projectId?:string}>("project",{command,id:target.id,name:form?.get("name")??target.name,revision:target.revision,
    confirmId:command==="delete"?target.id:undefined,copyFrom:form?.get("copy")?p!.id:undefined,investigate:!!form?.get("investigate"),
    roots:String(form?.get("roots")??"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean)});
   if(command==="save"){location.reload();return}
   go(data.projectId);
  }catch(e){fail((e as Error).message);wait(false)}
 }
 return <>
  <div className="project-pick">
   <select aria-label="切換專案" disabled={disabled} value={p.id} onChange={e=>go(e.target.value)}>
    {projects.filter(x=>!x.archived).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
   </select>
   <button onClick={()=>{fail("");set("save")}} disabled={disabled} title="專案設定"><FolderCog size={17}/></button>
   <button onClick={()=>{fail("");set("new")}} disabled={disabled} title="新增專案"><Plus size={17}/></button>
  </div>
  {mode&&<Modal title={mode==="new"?"新增專案":"專案設定"} close={()=>set(undefined)}>
    <form className="project-form" onSubmit={e=>{e.preventDefault();void run(mode,p,new FormData(e.currentTarget))}}>
     <label>專案名稱<input name="name" required maxLength={80} defaultValue={mode==="save"?p.name:""}/></label>
     {mode==="new"&&<label className="toggle-project"><input name="copy" type="checkbox"/> 複製「{p.name}」成員、模型與工具設定，排除指示、記憶和資料授權</label>}
     <label>專案來源（每行一個本機資料夾或檔案）
     <textarea rows={4} name="roots" defaultValue={mode==="save"?p.roots.join("\n"):""}/></label>
     <small>新增討論串會預填這些來源。已綁定的快照獨立保留，可在各串工作區縮小範圍。</small>
     <label className="toggle-project"><input name="investigate" type="checkbox" defaultChecked={mode==="save"&&p.investigate}/> 授權本專案地端成員自主唯讀調查</label>
     <small>允許檢索原始碼與專案設定，含快照以外的內容。執行調查後，這個討論串會限制為地端，避免搜尋內容轉交雲端。</small>
     {error&&<div role="alert">{error}</div>}
     <div>{mode==="save"&&<button type="button" disabled={waiting} onClick={()=>run("archive",p)}>封存專案</button>}
      <button className="primary" disabled={waiting} type="submit">{mode==="save"?"儲存設定":"建立專案"}</button></div>
     {mode==="save"&&projects.filter(x=>x.archived).map(x=><div key={x.id}>{x.name}
     <button type="button" disabled={waiting} onClick={()=>run("restore",x)}>還原</button>
     <button type="button" disabled={waiting} onClick={()=>run("delete",x)}>永久刪除</button></div>)}
    </form>
  </Modal>}
 </>
}
