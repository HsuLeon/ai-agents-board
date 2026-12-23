import { requireOperator } from "@/lib/operator";
import {activeProject} from "@/lib/projects";
import { label, stage } from "@/lib/ui-text";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { scanWatchdog, listTasks } from "@/lib/db";
import { StatusPill } from "@/components/status-pill";

export const dynamic = "force-dynamic";

async function scanAction(projectId:string) {
  "use server";
  await requireOperator();

  await scanWatchdog(new Date(),projectId);
  revalidatePath("/watchdog");
  revalidatePath("/board");
  revalidatePath("/blocked");
}

export default async function WatchdogPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;
  const tasks = await listTasks(projectId);
  const stalledTasks = tasks.filter((task) => task.status === "stalled");
  const leaseBacklog = tasks.filter((task) =>
    task.leases.some((lease) => ["assigned", "acknowledged", "queued", "claimed", "in_progress"].includes(lease.status))
  );

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>逾時監控</h1>
          <p>檢查執行中的任務租約。租約逾期時，系統會將任務標記為停滯，並記錄原因與狀態變更。</p>
        </div>
        <form action={scanAction.bind(null,projectId)}>
          <button className="button primary" type="submit">
            立即掃描
          </button>
        </form>
      </section>

      <section className="metrics" aria-label="逾時監控統計">
        <div className="metric">
          <span>有租約的任務</span>
          <strong>{leaseBacklog.length}</strong>
        </div>
        <div className="metric">
          <span>停滯任務</span>
          <strong>{stalledTasks.length}</strong>
        </div>
        <div className="metric">
          <span>可掃描任務</span>
          <strong>{tasks.length}</strong>
        </div>
        <div className="metric">
          <span>已完成任務</span>
          <strong>{tasks.filter((task) => task.status === "done").length}</strong>
        </div>
      </section>

      <section className="grid-two">
        <div className="panel">
          <h2>租約監控清單</h2>
          <div className="stack">
            {leaseBacklog.length === 0 ? <p className="muted">目前沒有有效租約。</p> : null}
            {leaseBacklog.map((task) => (
              <Link className="task-card" href={`/tasks/${task.id}`} key={task.id}>
                <h3>{task.title}</h3>
                <div className="task-card-meta">
                  <StatusPill status={task.status} />
                  {task.leases.map((lease) => (
                    <span className="pill" key={lease.id}>
                      {label(lease.status)} {lease.leaseUntil ? `到期時間 ${new Date(lease.leaseUntil).toLocaleTimeString("zh-TW")}` : ""}
                    </span>
                  ))}
                </div>
              </Link>
            ))}
          </div>
        </div>

        <div className="panel">
          <h2>停滯任務</h2>
          <div className="stack">
            {stalledTasks.length === 0 ? <p className="muted">目前沒有停滯的任務。</p> : null}
            {stalledTasks.map((task) => (
              <Link className="task-card" href={`/tasks/${task.id}`} key={task.id}>
                <h3>{task.title}</h3>
                <div className="task-card-meta">
                  <StatusPill status={task.status} />
                  {task.previousStatus ? <span className="pill">原階段 {stage(task.previousStatus)}</span> : null}
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
