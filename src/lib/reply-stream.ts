export class UserError extends Error {}
export function safeMessage(error:unknown,fallback:string){
  return error instanceof UserError ? error.message : fallback;
}

// Never return a provider's response body. Only retain explicit context counts.
export async function modelFailure(response:Response){
  const code="Ollama HTTP "+response.status;
  const detail=await response.json().catch(()=>null);
  const reason=typeof detail?.error==="string"?detail.error.slice(0,2000):"";
  const counts=reason.match(/(?:input length|input tokens|prompt length|input)\D{0,20}(\d{1,9}).{0,100}?(?:context length|context limit|maximum|limit|context)\D{0,20}(\d{1,9})/i);
  if(counts && Number(counts[1])>Number(counts[2]))
    return new UserError(code+"，輸入 "+counts[1]+" tokens 超過上下文上限 "+counts[2]+"，請縮減內容或提高上限。");
  if(/(?:exceed|too long|larger than|too large).{0,60}context|context.{0,40}(?:exceed|too long|too small)/i.test(reason))
    return new UserError(code+"，輸入超出上下文限制，請縮減內容或提高上限。");
  return new UserError(code+"，請檢查模型設定與服務紀錄。");
}

export type Progress={stage:"waiting"|"thinking"|"writing";note?:string;delta?:string};

const maxLineLength=2_000_000;
function checkLength(line:string){
  if(line.length>maxLineLength)throw new UserError("串流的單筆資料過大。");
}

export async function* jsonLines(stream:ReadableStream<Uint8Array>){
  const reader=stream.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let buffer="";
  try{
    for(;;){
      const {value,done}=await reader.read();
      try{buffer+=decoder.decode(value,{stream:!done});}
      catch{throw new UserError("串流文字編碼異常，請重試。");}
      const lines=buffer.split("\n");
      buffer=done?"":lines.pop()!;
      for(const line of lines){
        checkLength(line);
        if(!line.trim())continue;
        let event;
        try{event=JSON.parse(line);}
        catch{throw new UserError("串流資料格式不完整，請重試。");}
        yield event;
      }
      if(done)break;
      checkLength(buffer);
    }
  }finally{
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export async function readAnswer<T>(response:Response,progress:(event:Progress)=>void):Promise<T>{
  if(!response.body)throw new UserError("未收到串流。");
  for await(const event of jsonLines(response.body)){
    if(event.error)throw new UserError(event.error);
    if(event.reply)return event.reply;
    if(event.stage)progress(event);
  }
  throw new UserError("回覆傳輸中斷，請確認紀錄後再重試。");
}

export class OllamaIdleError extends UserError {}


export type StreamSettings={
  firstMs?:number; totalMs?:number; context?:number; onActivity?:(stage:Progress["stage"])=>void;
};
export async function ollamaAnswer(url:string,model:string,prompt:string,signal:AbortSignal,
  progress?:(event:Progress)=>void,idleMs=240000,format?:object,settings:StreamSettings={}){
  const idle=new AbortController(),total=new AbortController();
  const firstMs=settings.firstMs??idleMs,totalMs=settings.totalMs??1800000;
  const deadline=setTimeout(()=>total.abort(),totalMs);
  let timer=setTimeout(()=>idle.abort(),firstMs),body="",thinking=false,writing=false;
  try{
    settings.onActivity?.("waiting");
    const response=await fetch(url,{
      method:"POST",redirect:"error",cache:"no-store",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({model,format,stream:true,options:settings.context?{num_ctx:settings.context}:undefined,
        messages:[{role:"user",content:prompt}]}),
      signal:AbortSignal.any([signal,idle.signal,total.signal])
    });
    if(!response.ok)throw await modelFailure(response);
    if(!response.body)throw new UserError("Ollama 沒有回覆內容。");
    for await(const part of jsonLines(response.body)){
      signal.throwIfAborted();
      if(part.error)throw new UserError("Ollama 回報生成失敗，請檢查主機紀錄。");
      const delta=part.message?.content,reasoning=part.message?.thinking;
      if((typeof delta==="string"&&delta)||(typeof reasoning==="string"&&reasoning)){
        clearTimeout(timer);timer=setTimeout(()=>idle.abort(),idleMs);
        settings.onActivity?.(typeof delta==="string"&&delta?"writing":"thinking");
        if(delta&&typeof delta==="string"){
          body+=delta;
          if(body.length>2_000_000)throw new UserError("回覆過大，請縮小本次要求。");
          if(!format)progress?.({stage:"writing",delta});
          else if(!writing)progress?.({stage:"writing"});
          writing=true;
        }else if(!thinking&&!body){
          thinking=true;
          progress?.({stage:"thinking"});
        }
      }
      if(part.done===true){
        if(part.done_reason==="length")throw new UserError("Ollama 已達生成長度上限，回覆被截斷。");
        if(!body.trim())throw new UserError("模型未產生回答，請重試。");
        const count=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:undefined;
        return {body:body.trim(),model:part.model||model,input:count(part.prompt_eval_count),output:count(part.eval_count)};
      }
    }
    throw new UserError("Ollama 串流提前中斷，未儲存不完整的回覆。");
  }catch(e){
    signal.throwIfAborted();
    if(total.signal.aborted)throw new UserError("已達本次模型呼叫總時限 "+Math.round(totalMs/1000)+" 秒，已停止。");
    if(idle.signal.aborted || (e instanceof Error && e.name==="TimeoutError"))
      throw new OllamaIdleError(thinking||writing?"連續 "+Math.round(idleMs/1000)+" 秒沒有新輸出，回覆逾時。":"等待首次輸出超過 "+Math.round(firstMs/1000)+" 秒。");
    if(e instanceof SyntaxError||e instanceof TypeError)throw new UserError("Ollama 連線中斷或回傳格式異常，請檢查主機後重試。");
    throw e;
  }finally{clearTimeout(timer);clearTimeout(deadline);}
}
