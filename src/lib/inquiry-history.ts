import {prisma} from "./prisma";
import type {Hit} from "./inquiry";
import type {Goal} from "./inquiry-plan";
import type {ReplyEvent} from "./chat";

// Only recheck citations tied to this member's completed investigations. Never
// construct a disk path from model text. Resolve names against recorded hashes.
export async function priorEvidence(roomId:string,agentId:string,version:string,before:number,goal:Goal,
  signal:AbortSignal,read:(file:string,digest:string)=>Promise<string[]|undefined>){
  const hits:Hit[]=[];
  const notes:string[]=[];
  const replies=await prisma.chatMessage.findMany({where:{roomId,agentId,id:{lt:before},replyTo:{not:null},
    source:{startsWith:"唯讀調查 · "}},orderBy:{id:"desc"},take:6,select:{id:true,replyTo:true,body:true}});
  const checked=new Set<string>();
  let files=0;
  for(const reply of replies){
    if(files>=12||hits.length>=24)break;
    const q=await prisma.chatMessage.findFirst({where:{roomId,id:reply.replyTo!,source:"單人唯讀調查"},select:{targets:true,body:true}});
    if(!q||!JSON.parse(q.targets).some((t:{id:string;investigationScope?:string})=>t.id===agentId&&t.investigationScope===version))continue;
    if(goal.terms.length&&!goal.terms.some(t=>q.body.toLowerCase().includes(t.toLowerCase())))continue;
    const log=await prisma.roomMemory.findUnique({where:{roomId_slot:{roomId,slot:"reply-log:"+reply.replyTo}},select:{content:true}});
    // A cached search can belong to a different member. Only follow exact IDs
    // recorded on this member's own completed answer in the same scope.
    const event=(JSON.parse(log?.content??"[]") as ReplyEvent[]).at(-1);
    const exact=event?.inquiryIds;
    const ids=exact??[...new Set([...(event?.detail??"").matchAll(/ · ([0-9a-f]{8})$/gm)].map(m=>m[1]))].slice(0,10);
    if(!ids.length)continue;
    const refs=new Map<string,Set<number>>();
    for(const match of reply.body.slice(0,24000).matchAll(/([\w.-]+\.(?:h(?:pp|xx)?|cpp|cxx|cc|c|cs|[jt]sx?|py|java|rs|go|vcx?proj|sln))[\x60* ]*(?:[:：#]\s*L?|L)\s*(\d{1,7}(?:\s*\/\s*L?\d{1,7})*)/gi)){
      const name=match[1].toLowerCase(),lines=refs.get(name)??new Set<number>();
      for(const n of match[2].match(/\d+/g)??[])lines.add(Number(n));
      refs.set(name,lines);
    }
    if(!refs.size)continue;
    // Legacy events only have a short ID. Require the same author and reject
    // missing or ambiguous references rather than guessing a source.
    const rows=await prisma.inquiry.findMany({where:{roomId,version,...(exact
      ?{id:{in:ids}}
      :{agentId,OR:ids.map(k=>({id:{startsWith:k}}))})},
      select:{id:true,hashes:true},take:11});
    if(rows.length!==ids.length||(!exact&&new Set(rows.map(row=>row.id.slice(0,8))).size!==ids.length))continue;
    const paths=new Map<string,Map<string,string>>();
    for(const row of rows){
      for(const [file,digest] of Object.entries(JSON.parse(row.hashes) as Record<string,string>)){
        const name=file.split("/").at(-1)!.toLowerCase();
        if(digest.startsWith("dir:")||!refs.has(name))continue;
        const group=paths.get(name)??new Map<string,string>();
        group.set(file,group.has(file)&&group.get(file)!==digest?"":digest);paths.set(name,group);
      }
    }
    // Prefer primary source citations over build references already covered by the planner.
    for(const [name,lines] of [...refs].sort(([a],[b])=>Number(/\.(sln|vcx?proj)$/.test(a))-Number(/\.(sln|vcx?proj)$/.test(b)))){
      if(files>=12||hits.length>=24)break;
      const group=paths.get(name);
      if(group?.size!==1)continue;
      const [[file,digest]]=[...group];
      const pending=[...lines].filter(n=>n>0&&!checked.has(file+":"+n));
      if(!pending.length)continue;
      signal.throwIfAborted();files++;
      const content=await read(file,digest);
      if(!content){notes.push("第 "+reply.id+" 則 "+name+" 已變更或無法讀取，舊引用未驗證");continue;}
      for(const n of pending){
        if(hits.length>=24)break;
        if(!content[n-1]?.trim())continue;
        checked.add(file+":"+n);
        hits.push({file,line:n,text:content[n-1],term:"第 "+reply.id+" 則舊引用複查"});
      }
    }
  }
  return {hits,notes};
}
