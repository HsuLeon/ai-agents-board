import assert from "node:assert/strict";
import { test } from "node:test";
import { routeDraft, mentionQuery, attachText } from "../src/lib/mentions.ts";

const members = ["Kai","Mia","Alex","Luna","Dev Ops","小明"].map((name, id) => ({
  id: String(id), name, roles: [name === "Mia" ? "pm" : "engineer"]
}));
const resolve = (body, ready = members) => routeDraft(body, members, ready);
const names = (body, ready) => resolve(body, ready).recipients.map(a => a.name);

test("mention order, deduplication, and no sticky selection", () => {
  assert.deepEqual(names("@Alex @Kai @alex 請討論"), ["Alex","Kai"]);
  assert.deepEqual(names("請@Kai、@Alex：開始"), ["Kai","Alex"]);
  assert.deepEqual(names("@小明 @Dev Ops 請接手"), ["小明","Dev Ops"]);
  assert.deepEqual(names("下一則訊息"), ["Mia"]);
  assert.deepEqual(names("@Kai請實作，@Luna請驗收"), ["Kai","Luna"]);
});
test("meeting questions use the selected host unless explicitly addressed",()=>{
  const ask=(text,ready=members)=>routeDraft(text,members,ready,members[3].id);
  assert.deepEqual(ask("請解釋").recipients,[members[3]]);
  assert.deepEqual(ask("@Mia 我看不懂").recipients,[members[1]]);
  assert.deepEqual(ask("@Kai @Alex").recipients,[members[0],members[2]]);
  assert.equal(ask("@Alex",members.slice(0,2)).recipients.length,0);
  assert.equal(ask("請解釋",members.slice(0,2)).recipients.length,0);
});
test("@all includes only available members, each once", () => {
  assert.deepEqual(names("@Alex @ALL @Kai",members.slice(0,3)), ["Alex","Kai","Mia"]);
  assert.deepEqual(names("@all 請回報",members.slice(0,2)), ["Kai","Mia"]);
});
test("invalid, ambiguous or unavailable mentions never route to PM", () => {
  for (const value of ["@Alex2", "@Kai @bad", "@", "@alligator"]) {
    assert.ok(resolve(value).issue);
    assert.deepEqual(names(value), []);
  }
  assert.ok(resolve("@Alex",members.slice(0,2)).issue);
  assert.ok(resolve("hello",[members[0]]).issue);
  assert.ok(routeDraft("@Kai", [...members, {...members[0],id:"20"}], members).issue);
});
test("code, file contents and email addresses do not add recipients", () => {
  assert.deepEqual(names("Hi leon@Kai.com and `@Alex`"), ["Mia"]);
  assert.deepEqual(names(attachText("@Mia 請看", "@Kai.md", "例子\n```\n@all\n```\n@Alex")), ["Mia"]);
  assert.deepEqual(names("~~~js\n@all\n~~~\n@Alex"), ["Alex"]);
});
test("finds the mention being typed at the caret", () => {
  assert.deepEqual(mentionQuery("@Kai @Al 請看",8),{start:5,end:8,query:"al"});
  assert.equal(mentionQuery("a@example",9),undefined);
  assert.equal(mentionQuery("@Kai ",5),undefined);
});
