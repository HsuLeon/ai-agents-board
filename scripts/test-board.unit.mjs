import {test} from "node:test";
import assert from "node:assert/strict";
import {localOperator,workerEndpoint} from "../src/lib/access-policy.ts";
import {secret,redact} from "../src/lib/secret.ts";
import {modelFailure,safeMessage,UserError} from "../src/lib/reply-stream.ts";
import {agentSchema,taskSchema,transitionSchema} from "../src/lib/board-input.ts";

test("local operators require loopback and same-origin writes",()=>{
  const host="127.0.0.1:3000",origin="http://"+host;
  const check=(headers,write=true)=>localOperator(new Headers(headers),write);
  assert(check({host,origin}));
  assert(check({host},false));
  assert(check({host,origin:"http://127.0.0.1","sec-fetch-site":"same-origin"}));
  assert(!check({host,origin:"http://127.0.0.1"}));
  assert(!check({host,origin:"http://127.0.0.1","sec-fetch-site":"same-site"}));
  assert(!check({host,origin:"http://127.0.0.1:4000","sec-fetch-site":"same-origin"}));
  assert(!check({host,origin:"http://localhost","sec-fetch-site":"same-origin"}));
  for(const h of [{host},{host,origin:"null"},{host:"192.168.1.1",origin},{host,origin,authorization:"Bearer sample"},
    {host,origin,"sec-fetch-site":"cross-site"},{host,origin:"http://localhost:3000"}])assert(!check(h));
});
test("worker endpoint scope excludes management and chat",()=>{
  assert(workerEndpoint("/api/tasks/abc/reports/qa","POST"));
  assert(workerEndpoint("/api/tasks/abc","GET"));
  for(const path of ["/api/chat","/api/tasks/abc/transition","/api/agents","/api/orchestrator/dispatch"])
    assert(!workerEndpoint(path,"POST"));
});
test("credentials are detected in raw, JSON and escaped excerpts",()=>{
  for(const s of ["postgresql://demo:demoonly@localhost/db","secret=demoonly","token=demoonly","password=demoonly",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.testSignatureOnly","Authorization: Bearer demoonly",
    JSON.stringify({token:"demoonly"}), JSON.stringify(JSON.stringify({token:"demoonly"})), "aab_"+"x".repeat(43)])
    assert(secret.test(s),s);
  for(const s of ["token count = 12345","token=process.env.DEMO","secret=<placeholder>","password=$PASSWORD","測試結論"])
    assert(!secret.test(s),s);
});
test("diagnostics show evidence only, never arbitrary upstream content",async()=>{
  assert.equal(safeMessage(new Error("中文 upstream"),"safe"),"safe");
  const detail=await modelFailure(Response.json({error:"input length 16985 exceeds context length 16384 中文 upstream"},{status:400}));
  assert(detail instanceof UserError);
  assert.match(detail.message,/16985.*16384/);
  assert.doesNotMatch(detail.message,/upstream/);
  const unknown=await modelFailure(Response.json({error:"中文 upstream"},{status:400}));
  assert.match(unknown.message,/400/);
  assert.doesNotMatch(unknown.message,/upstream|上下文/);
});
test("management validation rejects invalid limits and stale or incomplete commands",()=>{
  for(const n of [NaN,0,-1,1.1,101])assert(!agentSchema.safeParse({name:"A",roles:["pm"],provider:"manual",maxConcurrentTasks:n}).success);
  assert(!taskSchema.safeParse({title:" ",goal:"x"}).success);
  assert(!transitionSchema.safeParse({toStatus:"done"}).success);
});

test("source statements survive, actual values are masked before indexing",()=>{
  for(const s of ["function login(token: string) {","interface A { password: string; }","token = strtok(NULL, sep);",
    "char *token = nextToken(buf);","std::string password = m_szPassword;","請問 token: 剩餘數量怎麼看","token = getToken()","token = obj.value;"])
    assert.equal(redact(s).text,s);
  const input='password="demo value";\r\n-----BEGIN PRIVATE KEY-----\r\ndemo\r\n-----END PRIVATE KEY-----\r\nsafe()';
  const result=redact(input);
  assert.equal(result.text,'password="[已遮蔽]";\r\n[已遮蔽]\r\n\r\n\r\nsafe()');
  assert.equal(result.high,1);assert.equal(result.low,1);
  for(const encode of [JSON.stringify,v=>JSON.stringify(JSON.stringify(v))]){
    const data=encode({password:'fake"tail-value',ok:"keep"});
    assert.equal(redact(data).text,encode({password:"[已遮蔽]",ok:"keep"}));
  }
  assert.doesNotMatch(redact(JSON.stringify(JSON.stringify({token:"demoonly"}))).text,/demoonly/);
});
