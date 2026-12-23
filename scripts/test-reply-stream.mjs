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

import {monitor,alive} from "../src/lib/model-clock.ts";
import {fit,latest} from "../src/lib/context-budget.ts";

test("16K preserves current instructions and reduces whole sections in order",()=>{
  const build=k=>["最新需求與核准內容","輸出 JSON",
    ...latest(Array(8).fill("舊".repeat(2000)),k.history),
    ...latest(Array(8).fill("筆".repeat(1800)),k.notes),
    ...latest(Array(8).fill("證".repeat(1500)),k.evidence)].join("\n");
  const result=fit(build,16384);
  assert.deepEqual(result.cuts,["較舊對話","筆記節錄","調查證據"]);
  assert.ok(result.text.startsWith("最新需求與核准內容\n輸出 JSON"));
  assert.ok(!result.overflow&&result.tokens+result.reserve<=16384);
  assert.equal(fit(build).text,build({history:1,notes:1,evidence:1}));
  assert.ok(fit("必要".repeat(5000),16384).overflow);
});
for(const kind of ["派工","團隊討論"]){
  test(kind+" keeps a six minute stream alive through the 300s watchdog",async t=>{
    const controller=new AbortController(),start=Date.now();
    t.mock.timers.enable({apis:["Date","setTimeout"],now:start});
    const live=monitor(controller.signal,"test",kind,false);
    const parts=Array.from({length:7},(_,i)=>({message:{content:"1"},done:i===6,prompt_eval_count:12,eval_count:7}));
    mock(t,parts,60000);
    const result=ollamaAnswer("http://test.invalid","dummy","test",controller.signal,undefined,240000,
      kind==="團隊討論"?{type:"object"}:undefined,{context:16384,firstMs:300000,onActivity:live.tick});
    for(let i=1;i<=6;i++){
      await new Promise(resolve=>setImmediate(resolve));
      t.mock.timers.tick(60000);
      assert.ok(alive(controller,start));
    }
    assert.equal((await result).input,12);
    assert.equal((await result).body,"1111111");
    assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).options.num_ctx,16384);
    live.finish();
    assert.ok(alive(controller,start));
    t.mock.timers.tick(301000);
    assert.ok(!alive(controller,start));
  });
}
test("first output deadline and total duration are different failures",async t=>{
  mock(t,[],0,true);
  const invoke=settings=>ollamaAnswer("http://test.invalid","dummy","test",new AbortController().signal,undefined,240000,undefined,settings);
  await assert.rejects(invoke({firstMs:30}),/首次輸出/);
  await assert.rejects(invoke({firstMs:3000,totalMs:30}),/總時限/);
});
