import { requireOperator } from "@/lib/operator";
import {activeProject} from "@/lib/projects";
import { label } from "@/lib/ui-text";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { dispatchTasks, getAgentWorkloads, listDispatchCandidates } from "@/lib/db";
import { StatusPill } from "@/components/status-pill";

export const dynamic = "force-dynamic";

async function dispatchAction(projectId:string) {
  "use server";
  await requireOperator();

  await dispatchTasks(projectId);
  revalidatePath("/orchestrator");
  revalidatePath("/board");
  revalidatePath("/blocked");
  revalidatePath("/");
}

export default async function OrchestratorPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;
  const [candidates, workloads] = await Promise.all([listDispatchCandidates(projectId), getAgentWorkloads(projectId)]);

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>任務調度</h1>
          <p>依照負責角色，將尚未指派的任務分配給已啟用的成員。執行端負責確認、認領及定期回報進度。</p>
        </div>
        <form action={dispatchAction.bind(null,projectId)}>
          <button className="button primary" type="submit">
            立即派工
          </button>
        </form>
      </section>

      <section className="metrics" aria-label="調度統計">
        <div className="metric">
          <span>待派工任務</span>
          <strong>{candidates.length}</strong>
        </div>
        <div className="metric">
          <span>已啟用成員</span>
          <strong>{workloads.filter(({ agent }) => agent.status === "active").length}</strong>
        </div>
        <div className="metric">
          <span>剩餘可接任務數</span>
          <strong>{workloads.reduce((total, item) => total + item.capacity, 0)}</strong>
        </div>
        <div className="metric">
          <span>工作中的成員</span>
          <strong>{workloads.filter((item) => item.activeTaskCount > 0).length}</strong>
        </div>
      </section>

      <section className="grid-two">
        <div className="panel">
          <h2>待派工任務</h2>
          <div className="stack">
            {candidates.length === 0 ? <p className="muted">目前沒有需要指派的任務。</p> : null}
            {candidates.map((task) => (
              <Link className="task-card" href={`/tasks/${task.id}`} key={task.id}>
                <h3>{task.title}</h3>
                <div className="task-card-meta">
                  <StatusPill status={task.status} />
                  <span className="pill">P{task.priority}</span>
                  {task.currentOwnerRole ? <span className="pill">{label(task.currentOwnerRole)}</span> : null}
                </div>
              </Link>
            ))}
          </div>
        </div>

        <div className="panel">
          <h2>成員工作量</h2>
          <div className="stack">
            {workloads.map(({ agent, activeTaskCount, capacityUsedCount, capacity, activeTasks }) => (
              <article className="task-card" key={agent.id}>
                <h3>{agent.name}</h3>
                <div className="task-card-meta">
                  <span className="pill">{label(agent.status)}</span>
                  {agent.roles.map((role) => (
                    <span className="pill" key={role}>
                      {label(role)}
                    </span>
                  ))}
                  <span className="pill">追蹤中 {activeTaskCount} 項</span>
                  <span className="pill">已使用 {capacityUsedCount}/{agent.maxConcurrentTasks} 個名額</span>
                  <span className="pill">{capacity} 個可用名額</span>
                </div>
                {activeTasks.length > 0 ? (
                  <div className="inline-list">
                    {activeTasks.map((task) => (
                      <Link href={`/tasks/${task.id}`} className="pill" key={task.id}>
                        {task.id}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
