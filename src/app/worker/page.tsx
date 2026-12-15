import {activeProject} from "@/lib/projects";
import { WorkerConsole } from "@/components/worker-console";
import { listAgents, listTasks } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function WorkerPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;
  const [agents, tasks] = await Promise.all([listAgents(projectId), listTasks(projectId)]);

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>執行端主控台</h1>
          <p>
            正式連接前，可在這裡模擬 Codex、Claude 或 OpenClaw 的執行端 API 呼叫。
          </p>
        </div>
      </section>

      <WorkerConsole agents={agents} tasks={tasks} />
    </>
  );
}
