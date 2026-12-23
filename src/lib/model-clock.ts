import type {Progress} from "./reply-stream";
type Active={agent:string;roomId:string;started:number;last:number;stage:Progress["stage"];retry:boolean};
const host=globalThis as typeof globalThis & {boardActivity?:Map<AbortSignal,Set<Active>>};
const lastActivity=new WeakMap<AbortSignal,number>();
const live=host.boardActivity??=new Map<AbortSignal,Set<Active>>();
export function monitor(signal:AbortSignal,roomId:string,agent:string,retry:boolean){
  const set=live.get(signal)??new Set<Active>();
  const now=Date.now();
  const current:Active={agent,roomId,retry,started:now,last:now,stage:"waiting"};
  set.add(current);live.set(signal,set);
  return {
    tick(stage:Progress["stage"]){current.stage=stage;current.last=Date.now();},
    finish(){lastActivity.set(signal,Date.now());set.delete(current);if(!set.size)live.delete(signal);}
  };
}
export function alive(controller:AbortController|undefined,since:number){
  if(!controller||controller.signal.aborted)return false;
  const running=live.get(controller.signal);
  // Active model calls have their own independent first/idle/absolute deadlines.
  if(running?.size)return [...running].some(x=>Date.now()-x.last<Math.max(300000,timeout(x.stage==="waiting"?"FIRST":"IDLE")+10000));
  return Date.now()-Math.max(since,lastActivity.get(controller.signal)??0)<300000;
}
export function timeout(which:"FIRST"|"IDLE"|"TOTAL"){
  const raw=Number(process.env["AAB_OLLAMA_"+which+"_SECONDS"]);
  return 1000*(Number.isInteger(raw)&&raw>0&&raw<=86400?raw:{FIRST:300,IDLE:240,TOTAL:1800}[which]);
}
export function running(roomId:string){
  return [...live.values()].flatMap(rows=>[...rows].filter(row=>row.roomId===roomId));
}
