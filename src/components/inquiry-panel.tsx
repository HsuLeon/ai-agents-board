"use client";
import {useState} from "react";
import {Modal} from "./chat-dialogs";
import {api,useWorkspace} from "./workspace";
type Summary={directory?:{files:number;folders:number;direct?:number};masked?:string[];scanned:number;skipped:number;limited:boolean;reason:string;total:number;counts:Record<string,number>};
type Entry={id:string;actor:string;purpose:string;createdAt:string;summary:Summary;request:{terms:string[];path:string;tool:string}};
type Page=Summary & {id:string;page:number;pages:number;matched:number;filter:string;changed?:boolean;hits:{file:string;line:number;term:string;text:string;parent?:{line:number;text:string}}[]};
export function InquiryPanel(){
 const {board}=useWorkspace(),{roomId}=board;
 const [entries,set]=useState<Entry[]>(),[page,show]=useState<Page>(),[busy,wait]=useState(false),[error,fail]=useState("");
 async function refresh(id?:string,n=1,filter="",query?:object){
  wait(true);fail("");
  try{
   if(id||query)show(await api<Page>("inquiry",{roomId,id,page:n,filter,query}));
   if(!id)set(await api<Entry[]>("inquiry",{roomId}));
  }catch(e){fail((e as Error).message)}
  finally{wait(false)}
 }
 return <>
 <button onClick={()=>{show(undefined);set([]);void refresh()}}>調查紀錄</button>
 {entries&&<Modal title="唯讀調查紀錄" close={()=>set(undefined)}>
  <div className="inquiries">
  {board.project?.investigate?<form onSubmit={e=>{
   e.preventDefault();const data=new FormData(e.currentTarget);
   void refresh(undefined,1,"",{tool:data.get("tool"),path:data.get("path"),line:Number(data.get("line")||1),
    terms:String(data.get("terms")).split(/[,，]/).map(t=>t.trim()).filter(Boolean)})
  }}>
   <div><select name="tool" aria-label="查證方式"><option value="search_code">搜尋原始碼</option><option value="list_directory">列出目錄</option><option value="find_files">找檔案</option><option value="read_file">閱讀檔案</option><option value="read_context">前後文</option><option value="read_project">專案設定</option></select>
   <input name="path" placeholder="相對路徑或檔名" aria-label="相對路徑或檔名"/><input name="line" aria-label="起始行" type="number" min="1" placeholder="行號"/></div>
   <div><input name="terms" placeholder="搜尋文字，多詞以逗號分隔" aria-label="搜尋文字"/><button className="primary" disabled={busy}>唯讀查證</button></div>
  </form>:<p>在左側「專案設定」啟用地端成員自主唯讀調查，即可搜尋已授權的原始碼。</p>}
  {error&&<p role="alert">{error}</p>}
  {busy&&<p role="status">正在檢查資料與來源版本…</p>}
  <select disabled={busy} value={page?.id??""} aria-label="選擇調查" onChange={e=>e.target.value?void refresh(e.target.value):show(undefined)}>
   <option value="">{entries.length?"選一筆調查檢視證據":"本串尚無新調查"}</option>
   {entries.map(r=><option key={r.id} value={r.id}>{new Date(r.createdAt).toLocaleString("zh-TW")} · {r.actor} · {r.id.slice(0,8)} · {r.request.terms.join(" / ")||r.request.path||r.request.tool} · {r.summary.total} 筆</option>)}
  </select>
  {page&&<>
   <p>{entries.find(x=>x.id===page.id)?.purpose} · {page.id}<br/>掃描 {page.scanned} 份 · 略過 {page.skipped} 項 · {page.limited?"部分結果 · "+page.reason:page.skipped?"本批已結束，含略過項目":"此範圍已查完"} · 共 {page.total} 筆</p>
   {page.directory&&<p>本批清單 · 子樹檔案 {page.directory.files} 份{page.directory.direct!==undefined?"（其中本層 "+page.directory.direct+" 份）":""} · 目錄 {page.directory.folders} 個（含符合條件的目錄本身）</p>}
   {!!page.masked?.length&&<p>疑似憑證已遮蔽（最多列 50 份） · {page.masked.join("、")}</p>}
   {page.limited&&!page.changed&&board.project?.investigate&&<button disabled={busy} onClick={()=>void refresh(undefined,1,"",{tool:"continue_scan",id:page.id})}>接續掃描並另存下一批</button>}
   {page.changed&&<p role="alert">來源、授權或版本已變更，以下只供歷史追溯。</p>}
   <form key={page.id} onSubmit={e=>{e.preventDefault();void refresh(page.id,1,String(new FormData(e.currentTarget).get("filter")))}}>
    <div><input name="filter" aria-label="篩選命中內容" placeholder="在結果中篩選路徑、附檔名或文字"/><button disabled={busy}>篩選</button></div>
   </form>
   <div><button disabled={busy||page.page<=1} onClick={()=>void refresh(page.id,page.page-1,page.filter)}>上一頁</button>
    <span>{page.matched} 筆 · 本頁 {page.hits.length} 筆 · {page.pages?page.page:0} / {page.pages} 頁</span>
    <button disabled={busy||page.page>=page.pages} onClick={()=>void refresh(page.id,page.page+1,page.filter)}>下一頁</button></div>
   <section key={page.id+page.page+page.filter}>{page.hits.map((h,i)=><article key={i}><b>{h.file} {h.line?"L"+h.line:""}</b>{h.parent&&<p>所屬項目 L{h.parent.line} · {h.parent.text}</p>}<pre>{h.text}</pre></article>)}</section>
  </>}
  </div>
 </Modal>}
 </>
}
