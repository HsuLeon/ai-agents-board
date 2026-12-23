import {redact} from "./secret";
import {UserError} from "./reply-stream";
import {createHash} from "node:crypto";
import {homedir} from "node:os";
import {basename,dirname,isAbsolute,join,normalize,parse,relative,resolve,sep} from "node:path";
import {lstat,readdir,open,realpath} from "node:fs/promises";
import {documentFile,extract} from "./extract";
import type {Scope,Space,SourceFile} from "./space";

export const hash=(s:string|Buffer)=>createHash("sha256").update(s).digest("hex");
export class WorkspaceError extends UserError {}
export const blocked=/^(?:\.|node_modules$|vendor$|dist$|out$|build$|coverage$|obj$|bin$|__pycache__$|windows$|appdata$|programdata$|program files(?: \(x86\))?$|system volume information$)|(?:^|[._-])(?:passw(?:or)?d|secret[s]?|credentials?|api[_-]?key|private[_-]?key|tokens?|id_rsa|id_ed25519|auth|cookies?|env)(?:$|[._-])|(?:\.min\.(css|js)|\.pem|\.key|\.pfx|\.db|\.sqlite|\.log|\.lock)$/i;
const allowed=/^(?:readme|license|makefile|dockerfile|cmakelists\.txt)$|\.(?:txt|md|rst|adoc|jsonc?|ya?ml|toml|xml|csv|tsv|ini|conf|cfg|properties|sln|vcproj|vcxproj|csproj|gradle|cmake|sql|graphql|proto|py|rb|php|java|kt|swift|go|rs|scala|c|cc|cpp|cxx|h|hpp|hh|hxx|cs|vb|fs|vue|svelte|[cm]?[tj]sx?|html?|css|scss|less|sh|ps1|bat|cmd|lua|dart|r|pdf|docx|xlsx)$/i;
export {secret} from "./secret";
const canonical=(p:string)=>process.platform==="win32"?p.toLowerCase():p;
export async function safePath(input:string) {
  if(!isAbsolute(input)||input.includes("\0")||/^(?:[\\/]{2})/.test(input) ||
    (process.platform==="win32" && !/^[a-z]:[\\/][^:]+$/i.test(input)) ||
    input.split(/[\\/]/).some(s=>s===".."||/[ .]$/.test(s)||/^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(s)))
    throw new WorkspaceError("請使用本機絕對路徑，不支援網路位置、相對路徑或裝置。");
  const path=resolve(input);
  if(path===parse(path).root || [homedir(),dirname(homedir())].some(p=>canonical(p)===canonical(path)))
    throw new WorkspaceError("請指定專案子目錄，不可授權整個磁碟或使用者目錄。");
  let current=parse(path).root;
  for(const part of path.slice(current.length).split(sep)) {
    if(blocked.test(part))throw new WorkspaceError("不接受系統目錄、敏感檔或隱藏路徑。");
    current=join(current,part);
    const stat=await lstat(current);
    if(stat.isSymbolicLink()||stat.isFile()&&stat.nlink>1)throw new WorkspaceError("不接受連結或共用實體檔。");
  }
  if(canonical(normalize(await realpath(path)))!==canonical(path))throw new WorkspaceError("路徑指向其他位置。");
  return path;
}
export async function readSafe(path:string,limit:number) {
  await safePath(path);
  const handle=await open(path,"r");
  try {
    const stat=await handle.stat();
    if(!stat.isFile()||stat.nlink>1||stat.size>limit)throw new WorkspaceError("檔案類型、連結或大小不符限制。");
    const data=await handle.readFile();
    if(data.length!==stat.size)throw new WorkspaceError("讀取時檔案已改變。");
    return data;
  } finally {await handle.close();}
}

export type Snapshot={meta:Space;texts:string[]};
function include(scope:Scope,name:string,depth:number) {
  const path=name.toLowerCase();
  const match=scope.keywords.toLowerCase().split(/[\s,，]+/).filter(Boolean).some(k=>path.includes(k));
  const entry=/^(readme|changelog|license|main|index|app|package|cmakelists|makefile|dockerfile|pyproject|cargo|go\.mod)(\.|$)/i.test(basename(name));
  if(match||entry||scope.depth==="full")return true;
  if(scope.depth==="quick")return false;
  if(scope.depth==="standard")return depth<=2 && !/(?:lock\.json|(?:^|\/)tests?\/)/i.test(path);
  return !/(?:-lock\.json|\.generated\.|\.designer\.|\.g\.cs$)/i.test(path);
}

function segments(meta:Space,texts:string[]) {
  let batch:number[]=[],size=0;
  for(const [file,text] of texts.entries()) {
    let start=0,from=meta.files[file].firstLine??1;
    do {
      let end=Math.min(text.length,start+8000);
      if(end<text.length){
        const line=text.lastIndexOf("\n",end-1);
        if(line>start+3000)end=line+1;
        else if(/[\uD800-\uDBFF]/.test(text[end-1]))end--;
      }
      const part=text.slice(start,end);
      const next=from+(part.match(/\n/g)?.length??0);
      const to=Math.max(from,next-Number(part.endsWith("\n")));
      const f=meta.files[file];
      if(batch.length && (size+part.length>8500||batch.length>=8)) {
        meta.batches.push(batch);batch=[];size=0;
      }
      batch.push(meta.segments.length);size+=part.length;
      meta.segments.push({file,start,end,from,to,key:hash(JSON.stringify([meta.scope.roots[f.root].path,f.relative,f.hash,...(f.masked?[hash(part)]:[]),...(f.firstLine?[f.firstLine,hash(part)]:[]),start,end]))});
      start=end;from=next;
    }while(start<text.length);
  }
  if(batch.length)meta.batches.push(batch);
}

export async function scan(scope:Scope):Promise<Snapshot> {
  const meta:Space={version:"",scope,created:Date.now(),files:[],segments:[],batches:[],errors:[],omitted:[],local:scope.roots.some(r=>r.local)};
  const texts:string[]=[];
  const seen=new Set<string>();
  const excluded=new Set(scope.exclude);
  let visited=0,chars=0;
  const focus=scope.depth==="focus";
  const terms=scope.keywords.toLowerCase().split(/[\s,，、]+/).filter(Boolean);
  const candidates:{path:string;name:string;rel:string;root:number;score:number}[]=[];
  const folders:string[]=[],assets:string[]=[];
  function omit(name:string,reason:string) {
    if(focus && meta.omitted.length>=120){meta.skipped=(meta.skipped??0)+1;return;}
    meta.omitted.push(name+"　"+reason);
  }
  for(const [root,spec] of scope.roots.entries()) {
    let base:string;
    try {base=await safePath(spec.path);}
    catch(e){throw e instanceof WorkspaceError?e:new WorkspaceError("無法開啟第 "+(root+1)+" 個來源，請確認路徑與權限。");}
    const folder=(await lstat(base)).isDirectory();
    const label=(root+1)+"/"+basename(base);
    async function visit(path:string,depth:number,entry?:import('node:fs').Dirent) {
      if(++visited>(focus?180000:30000) || depth>50)throw new WorkspaceError("目錄過大或過深，請選擇更小的子目錄。");
      const rel=relative(base,path);
      const name=label+(rel?"/"+rel.split(sep).join("/"):"");
      const skip=(reason:string)=>{omit(name,reason);};
      if(blocked.test(basename(path)))return skip("排除規則");
      if(excluded.has(name))return skip("手動排除");
      const stat=entry?.isFile()&&focus&&allowed.test(basename(path))?entry:await lstat(path).catch(()=>null);
      if(!stat){meta.errors.push(name);return;}
      if(stat.isSymbolicLink() || stat.isFile() && 'nlink' in stat && stat.nlink>1)return skip("連結");
      if(stat.isDirectory()) {
        if(focus&&depth<=1&&folders.length<60)folders.push(name+"/");
        const list=await readdir(path,{withFileTypes:true}).catch(()=>null);
        if(!list){meta.errors.push(name);return;}
        for(const child of list.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
          if(focus&&child.isFile()&&!allowed.test(child.name)&&!/\.(x|dds|fbx|png|tga|obj|gltf|glb)$/i.test(child.name)){
            if(++visited>180000)throw new WorkspaceError("目錄過大，請選擇更小的子目錄。");
            meta.skipped=(meta.skipped??0)+1;
            continue;
          }
          await visit(join(path,child.name),depth+1,child);
        }
        return;
      }
      if(!stat.isFile()||!allowed.test(basename(path))) {
        if(focus&&stat.isFile()&&/\.(x|dds|fbx|png|tga|obj|gltf|glb)$/i.test(path)){
          if(!folder||!terms.length||terms.some(t=>name.toLowerCase().includes(t)))assets.push(name+" ("+('size' in stat?stat.size:0)+" B)");
          else skip("未符合關鍵字");
          return;
        }
        if(folder)return skip("不支援的格式");
        throw new WorkspaceError("請指定 UTF-8 原始碼、文字檔、PDF、DOCX 或 XLSX。");
      }
      if(focus){
        const file=basename(path).toLowerCase();
        const score=terms.reduce((n,t)=>n+(file.includes(t)?10:rel.toLowerCase().includes(t)?1:0),0);
        if(folder&&terms.length&&!score)return skip("未符合關鍵字");
        if(seen.has(canonical(path)))return skip("重複來源");
        seen.add(canonical(path));
        const dependency=/\/(third[_-]?party|external|dependencies|_dlib|_rlib)\//i.test(name);
        candidates.push({path,name,rel,root,score:folder?score*100-(dependency?5000:0)+(/^(readme|main|index|app)\b/.test(file)?20:0)-depth:99999});
        return;
      }
      if(folder&&!include(scope,rel.split(sep).join("/"),depth))return skip("調查深度");
      if(seen.has(canonical(path)))return skip("重複來源");
      const doc=documentFile.test(path);
      let data:Buffer,text:string;
      try {
        data=await readSafe(path,doc?12*1024*1024:2*1024*1024);
        text=await extract(path,data);
      } catch {meta.errors.push(name);return;}
      const filtered=redact(text);
      const masked=filtered.high+filtered.low;
      text=filtered.text;
      chars+=text.length;
      if(chars>8000000||meta.files.length>=3000)throw new WorkspaceError("超過 800 萬字或 3,000 份檔案，請縮小範圍。");
      seen.add(canonical(path));
      meta.files.push({name,root,relative:rel,hash:hash(data),size:data.length,lines:text.split("\n").length,
        ...(masked?{masked}:{}),editable:!masked&&spec.write&&!doc && !/\.(?:cmd|bat|ps1|sh)$/i.test(path)});
      texts.push(text);
    }
    await visit(base,0);
  }
  if(focus){
    const catalog=[...folders,...assets.slice(0,30)];

    meta.skipped=(meta.skipped??0)+Math.max(0,assets.length-30);
    const add=(name:string,root:number,rel:string,text:string,digest:string,size:number,firstLine:number)=>{
      meta.files.push({name,root,relative:rel,hash:digest,size,lines:text.split("\n").length,firstLine,editable:false});
      texts.push(text);
    };
    if(catalog.length&&!excluded.has("目錄與資產索引（節錄，未解析二進位）")){
      const text=catalog.join("\n");
      add("目錄與資產索引（節錄，未解析二進位）",0,"",text,hash(text),Buffer.byteLength(text),1);
    }
    let attempts=0,selected=0;
    for(const {path,name,root,rel} of candidates.sort((a,b)=>b.score-a.score)){
      if(selected>=12||++attempts>48){omit(name,"超出重點掃描範圍");continue;}
      try{
        const data=await readSafe(path,documentFile.test(path)?12*1024*1024:2*1024*1024);
        let text:string;
        try{text=await extract(path,data);}
        catch(e){
          if(documentFile.test(path)||data.includes(0))throw e;
          text=new TextDecoder("big5",{fatal:true}).decode(data);
        }
        const filtered=redact(text);
        text=filtered.text;
        const lines=text.split("\n");
        const hit=lines.findIndex(line=>terms.some(t=>line.toLowerCase().includes(t)));
        const first=Math.max(0,hit-5);
        const excerpt=lines.slice(first,first+100).join("\n").slice(0,rel?1200:6000);
        add(name,root,rel,excerpt,hash(data),data.length,first+1);
        if(filtered.high+filtered.low)meta.files.at(-1)!.masked=filtered.high+filtered.low;
        selected++;
      }catch{meta.errors.push(name);}
    }
  }
  segments(meta,texts);
  meta.version=hash(JSON.stringify([scope,meta.files,meta.errors]));
  return {meta,texts};
}
export function filePath(space:Space,file:SourceFile) {
  const base=resolve(space.scope.roots[file.root].path);
  return file.relative?join(base,file.relative):base;
}
