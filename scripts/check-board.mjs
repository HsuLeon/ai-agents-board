import {readdirSync,readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {join} from "node:path";
const app="src/app";
for(const path of readdirSync(app,{recursive:true})){
  if(!/\.tsx?$/.test(path))continue;
  const source=readFileSync(join(app,path),"utf8");
  for(const fragment of source.split(/["']use server["'];/).slice(1)){
    assert.match(fragment,/^\s*await requireOperator\(\);/,path+" must guard server actions");
  }
}
const pkg=JSON.parse(readFileSync("package.json","utf8"));
assert(!Object.values(pkg.scripts).some(cmd=>cmd.includes("db push")));
assert(pkg.dependencies.typescript);
for(const file of ["src/lib/agent-auth.ts","src/components/worker-console.tsx","scripts/mock-worker.mjs"]){
  assert(!/x-agent-id/i.test(readFileSync(file,"utf8")),file+" must use Bearer authentication");
}
console.log("Board entry point and deployment checks passed");
