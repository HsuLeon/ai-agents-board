import {z} from "zod";
export const contextPrefix="board:ollama-context:";
export const contextSize=z.union([z.number(),z.string().regex(/^\d{1,6}$/).transform(Number)]).pipe(z.number().int().min(1024).max(262144));
export function storedContext(caps:string[]){
  const raw=caps.find(c=>c.startsWith(contextPrefix));
  return contextSize.safeParse(raw?.slice(contextPrefix.length)).data;
}
import {UserError} from "@/lib/reply-stream";
import {isIPv4} from "node:net";
import {readFileSync} from "node:fs";
import {join} from "node:path";

export const hostPrefix="board:ollama-host:";
export const localHost="127.0.0.1";

export function validHost(host:string){
  if(host===localHost)return true;
  if(!isIPv4(host))return false;
  const [a,b]=host.split(".").map(Number);
  return a===10||a===172&&b>=16&&b<=31||a===192&&b===168;
}
export function checkedHost(host:string){
  if(!validHost(host))throw new UserError("請輸入區網 IPv4 位址，例如 192.168.1.50。本機請用 127.0.0.1。");
  return host;
}

// Only for records created before hosts were set per member. Never write this file.
let legacy:string|undefined;
export function legacyHost(){
  if(legacy)return legacy;
  try{
    legacy=checkedHost(readFileSync(join(process.cwd(),".aab-ollama-host"),"utf8").trim());
  }catch(e){
    if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;
    legacy=localHost;
  }
  return legacy;
}

export function memberHost(caps:string[]){
  const saved=caps.find(c=>c.startsWith(hostPrefix));
  return saved?checkedHost(saved.slice(hostPrefix.length)):legacyHost();
}
