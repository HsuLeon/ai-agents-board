import type {Entry,Hit} from "./inquiry";
import {estimate} from "./context-budget";
import {assess,boundaries,callLead,type Goal} from "./inquiry-plan";
import {action,dependency,hintsFor,relevance} from "./inquiry-rank";

type History={hits:Hit[];notes:string[]};
const shorten=(h:Hit)=>({...h,text:h.text.length>350?h.text.slice(0,350)+"…［節略］":h.text});
const key=(h:Hit)=>JSON.stringify([h.file,h.line,h.text.trim()]);
const overhead=estimate("");
const cost=(value:unknown)=>estimate(JSON.stringify(value))-overhead+1;

// Keep an audit of the final fitted prompt only. fit() may render it multiple times.
// Commit these counters only after the provider has returned successfully.
export function evidencePrompt(entries:Entry[],history:History,goal:Goal,question:string,
  snapshot:string,end:string,context?:number){
  const hints=hintsFor(question);
  const call=callLead(goal,entries.flatMap(e=>e.hits));
  const pools=[...entries.map(e=>e.hits),history.hits];
  const configurations=new Set<string>();
  const candidates=pools.flatMap((pool,i)=>pool.map((original,j)=>{
    const h=shorten(original),e=entries[i];
    let score=relevance(h,hints);
    if(!e)score+=38;
    else if(!h.line)score+=e.page.matched<=40?32:goal.inventory?14:1;
    else if(e.query.tool==="read_context"||e.query.tool==="read_file"){
      score+=Math.max(0,18-Math.abs(h.line-e.query.line));
      if(action.test(h.text))score+=16;
    }
    if(call&&h.file===call.lead.file&&h.line<=call.lead.line&&call.lead.line-h.line<=60&&
      (/::\w+\s*\(/.test(h.text)||/=\s*new\s+\w+/.test(h.text)))score+=27;
    if(/<ClCompile\b|<Compile\b/.test(h.text)&&hints.some(t=>h.text.toLowerCase().includes(t)))score+=15;
    if(original===call?.lead||original===call?.target)score+=45;
    if(dependency.test(h.text)&&hints.some(t=>h.text.toLowerCase().includes(t)))score+=14;
    if(/<ProjectGuid>|\.Build\.0\s*=/.test(h.text)){
      // Reserve distinct target platforms before spending space on repeated configurations.
      const platform=h.text.match(/\|([^|.]+)\.Build\.0\s*=/i)?.[1];
      score+=platform?25:35;
      if(platform&&!configurations.has(platform)){
        configurations.add(platform);score+=15;
      }
    }
    if(j===0)score+=24;
    const owner=h.parent;
    if(owner&&hints.some(t=>owner.text.toLowerCase().includes(t)))score+=h.line-owner.line<=2?15:0;
    if(h.term==="行"&&action.test(h.text))score+=14;
    return {i,j,h,score,price:cost(h),id:key(h)};
  })).sort((a,b)=>b.score-a.score||a.j-b.j||a.i-b.i);
  let audit:string[]=[];
  const render=(fraction:number)=>{
    // Cap the evidence portion even on hosts using an unknown default context.
    const limit=Math.floor(Math.min(24576,context?context*0.46:12500)*fraction);
    const labels=entries.map(({query:q,page:p,ranked})=>({
      id:p.id.slice(0,8),tool:q.tool,path:q.path||undefined,terms:q.terms.length?q.terms:undefined,
      filter:p.filter||undefined,page:ranked?"跨頁選取":p.page,pages:p.pages,
      total:p.total,matched:p.matched,scanned:p.scanned,limited:p.limited,reason:p.reason||undefined,skipped:p.skipped,directory:p.directory
    }));
    const sent:Hit[][]=pools.map(()=>[]);
    const seen=new Set<string>(),duplicates=pools.map(()=>0);
    let left=limit-cost(labels)-entries.length*24;
    for(const {i,h,price,id} of candidates){
      if(seen.has(id)){duplicates[i]++;continue;}
      if(left<price||!fraction)continue;
      sent[i].push(h);seen.add(id);left-=price;
    }
    const pages=labels.map((meta,i)=>({
      ...meta,provided:sent[i].length,remaining:meta.matched-sent[i].length,hits:sent[i]
    }));
    const previous=sent[entries.length];
    const missing=assess(goal,sent.flat());
    const coverage=missing.length?"待查 "+missing.join("、"):"仍須核對引用與結論";
    const lines=pages.map((p,i)=>{
      const masked=p.hits.filter(h=>h.text.includes("[已遮蔽]")).length;
      return (i+1)+". "+p.id+" · 總命中 "+p.total+" · 篩選後 "+p.matched+" · 候選 "+pools[i].length+
        " · 送入 "+p.provided+" · 重複省略 "+duplicates[i]+" · 含遮蔽 "+masked+(p.limited?" · 掃描未完":"");
    });
    const locations=new Map<string,Set<number>>();
    for(const hit of sent.flat()){
      if(!hit.line)continue;
      const list=locations.get(hit.file)??new Set<number>();
      list.add(hit.line);locations.set(hit.file,list);
    }
    const references=[...locations].map(([path,numbers])=>path+" L"+[...numbers].sort((a,b)=>a-b).join(", "));
    const review=previous.map(h=>h.file.split("/").at(-1)+":"+h.line);
    audit=["最終回答的證據（按步驟，重複行只送一次）",...lines,
      "舊引用複查 · 同版 "+history.hits.length+" 行 · 送入 "+previous.length+" 行"+(review.length?" · "+review.join("、"):""),
      ...history.notes,snapshot,coverage,...(references.length?["送入回答的原文位置（可能含節錄）",...references]:[])];
    const summary="\n本輪地端唯讀調查。"+end+"。"+boundaries+"\n"+snapshot+"\n按本輪實際提供的證據判斷："+coverage;
    if(!fraction||limit<cost(labels))return summary+"\n受上下文限制，本次未送入磁碟原文，不得引用未看到的內容。";
    return summary+
      "\n磁碟命中按相關性選取並跨步去重。total 是原始命中，matched 是篩選後筆數，provided 是本步送入筆數。remaining 含重複，不能據此推論缺檔。directory.files 是該範圍的子樹檔案、direct 是本層檔案，非快照。"+
      "\n"+pages.map(p=>JSON.stringify(p)).join("\n")+
      (previous.length?"\n以下為已核對同版檔案、重新讀取的舊引用行。僅證明行內容，舊結論仍須核對。\n"+JSON.stringify(previous):"")+
      (history.notes.length?"\n"+history.notes.join("\n"):"")+
      "\n回答前再檢查：快照與磁碟分列；只因本輪沒列出，請寫「本輪未重新驗證」，不能改判先前說法有誤。";
  };
  return Object.assign(render,{audit:()=>audit,inquiryIds:[...new Set(entries.map(e=>e.page.id))]});
}
