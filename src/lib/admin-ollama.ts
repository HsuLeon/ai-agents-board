import {headers} from "next/headers";
import {testOllamaHost} from "./chat-providers";
import {hostPrefix,contextPrefix,contextSize} from "./ollama-host";

// Server actions must enforce the same local-only boundary as the chat API.
export async function hostSettings(form:FormData,previous?:{provider:string;model?:string;ollamaHost?:string;ollamaContext?:number}){
  const prior=previous?.ollamaHost;
  const raw=form.get("ollamaContext");
  const size=raw===null?previous?.ollamaContext:raw===""?undefined:contextSize.parse(raw);
  const extra=size?[contextPrefix+size]:[];
  if(form.get("provider")!=="ollama")return prior?[hostPrefix+prior,...extra]:[];
  const host=String(form.get("ollamaHost")??"").trim();
  const model=String(form.get("model")??"").trim();
  if(!host||!model)throw Error("請先選擇 Ollama 主機與模型。");
  if(host!==prior||previous?.provider!=="ollama"||model!==previous.model){
    const h=await headers();
    const local=h.get("host")??"";
    if(process.env.AAB_LOCAL_CHAT!=="1"||process.env.npm_lifecycle_event?.endsWith(":lan")||
       !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(local)||h.get("origin")!=="http://"+local)
      throw Error("請在本機聊天室設定 Ollama 主機。");
    await testOllamaHost(host,model);
  }
  return [hostPrefix+host,...extra];
}
