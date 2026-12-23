import { z } from "zod";
import type { Member } from "./chat";
import { toolsFor } from "./dispatch";

export const depths={focus:"重點掃描（大型專案）",quick:"快速調查",standard:"標準調查",deep:"深度調查",full:"全面調查"};
export const scopeSchema=z.object({
  roots:z.array(z.object({
    path:z.string().trim().min(1).max(500),write:z.boolean(),local:z.boolean()
  })).min(1).max(12),
  depth:z.enum(["focus","quick","standard","deep","full"]),
  keywords:z.string().trim().max(240),
  exclude:z.array(z.string().max(600)).max(3000)
});
export type Scope=z.infer<typeof scopeSchema>;
export type SourceFile={name:string;root:number;relative:string;firstLine?:number;hash:string;lines:number;size:number;masked?:number;editable:boolean};
export type Segment={file:number;from:number;to:number;key:string;start:number;end:number};
export type Space={
  version:string; scope:Scope; local:boolean; created:number; files:SourceFile[];
  skipped?:number; omitted:string[]; errors:string[]; segments:Segment[]; batches:number[][];
};
export type Reader={
  notes:Record<string,string>; report?:string; error?:string; attempts:number;
  active?:number[]; updated:number; started?:number;
};
export type Preparation={
  version:string;readers:Reader[]; confirmed?:boolean;changed?:string;manual:boolean;retries:number;
};
export function canRead(a:Member) {return toolsFor(a.roles,a.capabilities).includes("read");}
export function progress(s:Space,r:Reader) {
  const unfinished=new Set<number>();
  for(const p of s.segments) if(!r.notes[p.key]) unfinished.add(p.file);
  return s.files.length-unfinished.size;
}
export function readerLabel(r:Reader) {
  if(r.report)return "已就緒";
  if(r.error)return "等待處理";
  if(!r.active)return "等待閱讀";
  return r.active.length?"閱讀中":"整理報告";
}
export function reference(s:Space,p:Segment) {
  return s.files[p.file].name+" L"+p.from+(p.to===p.from?"":"–"+p.to);
}
export function readyBarrier(s:Space,p:Preparation,count:number) {
  return s.version===p.version && !!s.files.length && !s.errors.length && p.readers.length===count &&
    p.readers.every(r=>!!r.report&&!r.error&&!r.active&&s.segments.every(piece=>!!r.notes[piece.key]));
}
export type Change={name:string;diff:string;before:string;after:string};
export type ChangeSet={target:string;version:string;id:string;agentId:string;agentName:string;taskId:string;changes:Change[];applied?:boolean;reverted?:boolean};
