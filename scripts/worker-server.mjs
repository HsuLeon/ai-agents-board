// Keep the operator UI on loopback. Remote workers use a protected tunnel to this listener.
import { spawn } from "node:child_process";
console.log("Worker API only on 127.0.0.1:3301. Use a secure tunnel for remote workers.");
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3301"],
  { stdio: "inherit", env: { ...process.env, AAB_WORKER_ONLY: "1", AAB_LOCAL_CHAT: "0" } });
child.on("exit", code => process.exitCode = code ?? 1);
