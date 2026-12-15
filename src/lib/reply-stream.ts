export type Progress={stage:"waiting"|"thinking"|"writing";delta?:string};

const maxLineLength=2_000_000;
function checkLength(line:string){
  if(line.length>maxLineLength)throw Error("串流的單筆資料過大。");
}

export async function* jsonLines(stream:ReadableStream<Uint8Array>){
  const reader=stream.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let buffer="";
  try{
    for(;;){
      const {value,done}=await reader.read();
      try{buffer+=decoder.decode(value,{stream:!done});}
      catch{throw Error("串流文字編碼異常，請重試。");}
      const lines=buffer.split("\n");
      buffer=done?"":lines.pop()!;
      for(const line of lines){
        checkLength(line);
        if(!line.trim())continue;
        let event;
        try{event=JSON.parse(line);}
        catch{throw Error("串流資料格式不完整，請重試。");}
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
  if(!response.body)throw Error("未收到串流。");
  for await(const event of jsonLines(response.body)){
    if(event.error)throw Error(event.error);
    if(event.reply)return event.reply;
    if(event.stage)progress(event);
  }
  throw Error("回覆傳輸中斷，請確認紀錄後再重試。");
}

export class OllamaIdleError extends Error {}

export async function ollamaAnswer(url:string,model:string,prompt:string,signal:AbortSignal,
  progress?:(event:Progress)=>void,idleMs=240000,format?:object){
  const idle=new AbortController();
  const reset=()=>setTimeout(()=>idle.abort(),idleMs);
  let timer=reset(),body="",thinking=false,writing=false;
  try{
    const response=await fetch(url,{
      method:"POST",redirect:"error",cache:"no-store",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({model,format,stream:true,messages:[{role:"user",content:prompt}]}),
      signal:AbortSignal.any([signal,idle.signal])
    });
    if(!response.ok||!response.body)throw Error("Ollama 回傳 HTTP "+response.status+"，請檢查模型和記憶體。");
    for await(const part of jsonLines(response.body)){
      signal.throwIfAborted();
      if(part.error)throw Error("Ollama 回報生成失敗，請檢查主機紀錄。");
      const delta=part.message?.content;
      const reasoning=part.message?.thinking;
      if((typeof delta==="string"&&delta)||(typeof reasoning==="string"&&reasoning)){
        clearTimeout(timer);timer=reset();
        if(delta&&typeof delta==="string"){
          body+=delta;
          // Coordination progress carries only the stage. Partial JSON stays server-side.
          if(!format)progress?.({stage:"writing",delta});
          else if(!writing)progress?.({stage:"writing"});
          writing=true;
        }else if(!thinking&&!body){
          thinking=true;
          progress?.({stage:"thinking"});
        }
      }
      if(part.done===true){
        if(part.done_reason==="length")throw Error("Ollama 已達生成長度上限，回覆被截斷。");
        if(!body.trim())throw Error("模型未產生回答，請重試。");
        return {body:body.trim(),model:part.model||model};
      }
    }
    throw Error("Ollama 串流提前中斷，未儲存不完整的回覆。");
  }catch(e){
    signal.throwIfAborted();
    if(idle.signal.aborted || (e instanceof Error && e.name==="TimeoutError"))
      throw new OllamaIdleError("連續 "+Math.round(idleMs/1000)+" 秒沒有新輸出，回覆逾時。");
    if(e instanceof SyntaxError||e instanceof TypeError)throw Error("Ollama 連線中斷或回傳格式異常，請檢查主機後重試。");
    throw e;
  }finally{clearTimeout(timer);}
}
