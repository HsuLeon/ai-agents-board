import {prisma} from "./prisma";
import type {Hit,coordinationLookup} from "./inquiry";
export const pageSize=40;
export const projectFile=/\.(?:sln|slnx|vcproj|vcxproj|csproj|props|targets|cmake)$/i;


export function matchesFilter(h:Hit,filter:string){
  return !filter||(h.file+" "+h.term+" "+h.text).toLowerCase().includes(filter);
}

// Walk original pages, not filtered page numbers. A late match can be the only relevant one.
export async function* batches(id:string,start:number,total:number,signal:AbortSignal){
  for(let i=start;i<=Math.ceil(total/pageSize);i+=32){
    signal.throwIfAborted();
    const rows=await prisma.inquiryPage.findMany({
      where:{inquiryId:id,page:{gte:i,lt:i+32}},orderBy:{page:"asc"},select:{content:true}
    });
    for(const row of rows)yield JSON.parse(row.content) as Hit[];
  }
}

export const codeFile=/\.(?:cpp|cc|cxx|c|cs|go|java|kt|py|rs|[cm]?[jt]sx?|lua|swift|php|vb|rb)$/i;
export const dependency=/^\s*(?:#\s*include\b|import\b|require\b)/;
export const definition=/^\s*(?!return\b|if\b|while\b|switch\b|for\b)(?:(?:[\w:*&<>]+\s+){1,6}[\w:~]+|[\w:]+::\w+)\s*\([^;]*(?:$|\{)/;
export const invocation=/(?:->|\.)\s*(\w+)\s*\(/;
export const action=/(?:load|create|open|read|init|parse|import|build)\w*\s*\(/i;
export function executable(h:Hit){
  return h.line>0&&codeFile.test(h.file)&&!(/^\s*(?:#|\/\/|\/\*|\*|return\s+(?:false|true|null)\b)/i.test(h.text));
}
export function hintsFor(topic:string){
  return [...new Set(topic.toLowerCase().match(/[a-z_][\w]{2,}/g))].slice(0,32);
}

export function relevance(hit:Hit,hints:string[]){
  const path="/"+hit.file.split("/").slice(2).join("/").toLowerCase();
  const text=hit.text, content=text.toLowerCase(), parent=hit.parent?.text.toLowerCase()??"";
  const exactValue=/^0x[\da-f]+$/i.test(hit.term)&&new RegExp("\\b"+hit.term+"(?![\\da-f])","i").test(text);
  const parts=path.split("/");
  const include=dependency.test(text);
  const direct=executable(hit)&&(invocation.test(text)||definition.test(text)||/=\s*new\s+\w+/.test(text));
  const targeted=hints.some(word=>parts.at(-1)?.includes(word));
  const build=projectFile.test(path);
  return Number(targeted)*4 + Math.min(3,hints.filter(word=>parts.includes(word)).length)*4
    + Math.min(3,hints.filter(word=>content.includes(word)).length)*3
    + Number(hints.some(word=>parent.includes(word)))*12
    + Number(build)*5 + Number(/ProjectConfiguration Include|<ProjectGuid>/i.test(text))*7
    + Number(/<ClCompile\b|<ProjectReference\b|<ExcludedFromBuild\b|\.Build\.0\s*=/.test(text))*8
    + Number(include)*12 + Number(include&&/[\\/]/.test(text))*4
    + Number(direct)*7 + Number(direct&&targeted)*4 + Number(direct&&action.test(text))*7
    + Number(direct&&targeted&&(/::\w+\s*\(/.test(text)&&action.test(text)||/=\s*new\s+\w+/.test(text)))*6
    + Number(direct&&/->\s*\w+\s*\(/.test(text))*3 + Number(exactValue)*3
    - Number(/\/(?:third[_-]?party|external|sdk|deps|[^/]*_include)\//.test(path))*12
    - Number(/^\s*(?:\/\/|\/\*|\*)/.test(text)||/\.(?:md|txt)$/.test(path))*9
    - Number(/^\s*#\s*define\s+new\s+DEBUG_NEW/i.test(text))*25
    - Number(hit.term.startsWith("_")&&!include&&!build&&!content.includes("/"+hit.term.toLowerCase()))*6;
}

// Coordination retains its per-term quota. A single investigation can keep a larger
// candidate pool for token-aware selection; neither mode changes stored result order.
export async function examples(
  page: Awaited<ReturnType<typeof coordinationLookup>>,
  terms: string[], topic: string, signal: AbortSignal, limit=pageSize
) {
  if(!page.matched)return [];
  const hints=hintsFor(topic),filter=page.filter.toLowerCase();
  const buckets=new Map(terms.map(term=>[term,[] as {hit:Hit;score:number}[]]));
  function consider(hit:Hit){
    const bucket=buckets.get(hit.term);
    if(!bucket||!matchesFilter(hit,filter))return;
    const score=relevance(hit,hints);
    if(bucket.length===limit&&score<=bucket[limit-1].score)return;
    const index=bucket.findIndex(item=>item.score<score);
    bucket.splice(index<0?bucket.length:index,0,{hit,score});
    if(bucket.length>limit)bucket.pop();
  }
  if(!filter||page.matched<=pageSize)page.hits.forEach(consider);
  if(page.matched>pageSize){
    for await(const rows of batches(page.id,filter?1:2,page.total,signal))rows.forEach(consider);
  }
  for(const bucket of buckets.values()){
    const files=new Set<string>();
    for(const item of bucket){
      if(files.has(item.hit.file))item.score-=2;
      files.add(item.hit.file);
    }
    bucket.sort((a,b)=>b.score-a.score);
  }
  const selected:Hit[]=[];
  const seen=new Set<string>();
  for(let i=0;i<limit;i++){
    for(const bucket of buckets.values()){
      const hit=bucket[i]?.hit;
      if(!hit)continue;
      const key=JSON.stringify([hit.file,hit.line,hit.text]);
      if(limit>pageSize&&seen.has(key))continue;
      seen.add(key);
      selected.push(hit);
      if(selected.length===limit)return selected;
    }
  }
  return selected;
}
