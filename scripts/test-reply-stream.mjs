import test from "node:test";
import assert from "node:assert/strict";
import {jsonLines,ollamaAnswer,readAnswer} from "../src/lib/reply-stream.ts";

const call=(cb,idle=250)=>ollamaAnswer("http://test.invalid","mock","question",new AbortController().signal,cb,idle);
function mock(t,parts,delay=0,stall=false){
  t.mock.method(globalThis,"fetch",async(_url,{signal})=>{
    let timer;
    return new Response(new ReadableStream({
      cancel(){clearTimeout(timer);},
      start(out){
        signal.addEventListener("abort",()=>{clearTimeout(timer);out.error(signal.reason);},{once:true});
        function next(){
          if(!parts.length){if(!stall)out.close();return;}
          const bytes=Buffer.from(JSON.stringify(parts.shift())+"\n");
          for(const b of bytes)out.enqueue(Uint8Array.of(b));
          timer=setTimeout(next,delay);
        }
        next();
      }
    }));
  });
}
test("thinking and text renew the idle timer across split UTF-8 frames",async t=>{
  mock(t,[{message:{thinking:"private"}},{message:{thinking:"more"}},{message:{content:"測試"}},{message:{content:"完成"},done:true}],120);
  const log=[];
  const result=await call(event=>log.push(event));
  assert.equal(result.body,"測試完成");
  assert.deepEqual(log,[{stage:"thinking"},{stage:"writing",delta:"測試"},{stage:"writing",delta:"完成"}]);
});
test("structured replies renew on activity and expose only stages",async t=>{
  mock(t,[{message:{thinking:"private"}},{message:{content:'{"ok":'}},{message:{content:'true}'}},{done:true}],100);
  const events=[];
  const format={type:"object"};
  const result=await ollamaAnswer("http://test.invalid","mock","test",new AbortController().signal,event=>events.push(event),250,format);
  assert.deepEqual(JSON.parse(result.body),{ok:true});
  assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body).format,format);
  assert.deepEqual(events,[{stage:"thinking"},{stage:"writing"}]);
});
test("an idle response is stopped",async t=>{
  mock(t,[{message:{content:"一半"}}],0,true);
  await assert.rejects(call(undefined,50),/沒有新輸出/);
});
test("premature EOF cannot be saved",async t=>{
  mock(t,[{message:{content:"一半"}}]);
  await assert.rejects(call(),/提前中斷/);
});
test("length limit cannot be saved",async t=>{
  mock(t,[{message:{content:"一半"},done:true,done_reason:"length"}]);
  await assert.rejects(call(),/截斷/);
});

test("oversized records fail regardless of how the transport splits them",async()=>{
  const full=Buffer.from(JSON.stringify({data:"a".repeat(2_000_001)})+"\n");
  for(const chunks of [[full],[full.subarray(0,1500000),full.subarray(1500000)],[full.subarray(0,-1)]]){
    const stream=new ReadableStream({start(out){for(const chunk of chunks)out.enqueue(chunk);out.close();}});
    await assert.rejects(jsonLines(stream).next(),/單筆資料過大/);
    assert.equal(stream.locked,false);
  }
});
test("malformed UTF-8 is rejected instead of silently changing the answer",async()=>{
  const bytes=Buffer.concat([Buffer.from('{"reply":"'),Buffer.from([0xff]),Buffer.from('"}\n')]);
  await assert.rejects(readAnswer(new Response(bytes),()=>{}),/文字編碼異常/);
});
test("partial text without a final reply is not accepted by the client",async()=>{
  const event=JSON.stringify({stage:"writing",delta:"一半"});
  await assert.rejects(readAnswer(new Response(event),()=>{}),/傳輸中斷/);
});
