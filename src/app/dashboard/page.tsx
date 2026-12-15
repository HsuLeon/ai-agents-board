import {activeProject} from "@/lib/projects";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardCheck, Clock3, Plus, Radar } from "lucide-react";
import { TaskCard } from "@/components/task-card";
import { listAgents, listTasks } from "@/lib/db";
import { formatDateTime, taskActivity } from "@/lib/activity";

export const dynamic = "force-dynamic";

export default async function DashboardPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;
  const [tasks, agents] = await Promise.all([listTasks(projectId), listAgents(projectId)]);
  const blocked = tasks.filter((task) => task.status === "blocked");
  const activeAgents = agents.filter((agent) => agent.status === "active");
  const done = tasks.filter((task) => task.status === "done");
  const inFlight = tasks.filter((task) => !["done", "blocked", "stalled"].includes(task.status));
  const recentActivity = tasks
    .flatMap((task) => taskActivity(task).map((item) => ({ task, item })))
    .sort((a, b) => Date.parse(b.item.at) - Date.parse(a.item.at))
    .slice(0, 5);

  return (
    <>
      <section className="page-heading dashboard-heading">
        <div>
          <h1>總覽</h1>
          <p>掌握任務進度、團隊工作量與需要處理的事項。</p>
        </div>
        <div className="dashboard-actions">
          <Link className="button primary" href={"/board?project="+projectId}>
            <ArrowRight size={16} />
            查看看板
          </Link>
          <Link className="button" href={"/tasks/new?project="+projectId}>
            <Plus size={16} />
            新增任務
          </Link>
          <Link className="button" href={"/reports?project="+projectId}>
            <ClipboardCheck size={16} />
            查看報告
          </Link>
          <Link className="button" href={"/watchdog?project="+projectId}>
            <Radar size={16} />
            逾時監控
          </Link>
        </div>
      </section>

      <section className="metrics" aria-label="專案統計">
        <div className="metric">
          <span>進行中的任務</span>
          <strong>{inFlight.length}</strong>
        </div>
        <div className="metric">
          <span>受阻任務</span>
          <strong>{blocked.length}</strong>
        </div>
        <div className="metric">
          <span>已啟用成員</span>
          <strong>{activeAgents.length}</strong>
        </div>
        <div className="metric">
          <span>已完成任務</span>
          <strong>{done.length}</strong>
        </div>
      </section>

      <section className="grid-two">
        <div className="panel">
          <h2>近期任務</h2>
          <div className="stack">
            {!tasks.length && <p className="muted">尚無任務。</p>}
            {tasks.slice(0, 4).map((task) => (
              <TaskCard key={task.id} task={task} agents={agents} />
            ))}
          </div>
        </div>
        <aside className="panel">
          <h2>任務提醒</h2>
          <div className="stack">
            <Link href={"/blocked?project="+projectId} className="text-action">
              <AlertTriangle size={16} />
              {blocked.length ? `有 ${blocked.length} 項受阻任務需要決策。` : "目前沒有受阻的任務。"}
            </Link>
            <Link href={"/questions?project="+projectId} className="text-action">
              <Clock3 size={16} />
              待回覆的問題共 {tasks.reduce((count, task) => count + task.questions.filter(q => q.status === "open").length, 0)} 個。
            </Link>
            <p className="inline-list">
              <CheckCircle2 size={16} />
              已完成 {done.length} 項任務。
            </p>
          </div>
        </aside>
      </section>

      <section className="panel" style={{ marginTop: 16 }}>
        <h2>近期動態</h2>
        <div className="timeline">
          {recentActivity.length === 0 ? <p className="muted">尚無活動紀錄。</p> : null}
          {recentActivity.map(({ task, item }) => (
            <div className="timeline-item" key={`${task.id}-${item.id}`}>
              <strong>{item.title}</strong>
              <Link className="text-action" href={"/tasks/"+task.id}>{task.title}</Link>
              <time dateTime={item.at}>{formatDateTime(item.at)}</time>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
