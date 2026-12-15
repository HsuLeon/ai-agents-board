import {activeProject} from "@/lib/projects";
import { label } from "@/lib/ui-text";
import Link from "next/link";
import { AlertTriangle, MessageSquareWarning, TimerReset } from "lucide-react";
import { TaskCard } from "@/components/task-card";
import { listAgents, listTasks } from "@/lib/db";
import type { Agent, AgentRole, Task, TaskQuestion } from "@/lib/types";

export const dynamic = "force-dynamic";

type WaitingItem = {
  id: string;
  task: Task;
  kind: "question" | "progress";
  title: string;
  body: string;
  targetRole?: AgentRole;
  targetAgentId?: string;
};

function agentName(agents: Agent[], id?: string) {
  return agents.find((agent) => agent.id === id)?.name ?? (id && label(id));
}

function questionTarget(question: TaskQuestion, agents: Agent[]) {
  if (question.targetAgentId) {
    return agentName(agents, question.targetAgentId);
  }

  return label(question.targetRole ?? "unassigned");
}

export default async function BlockedPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;
  const [agents, allTasks] = await Promise.all([listAgents(projectId), listTasks(projectId)]);
  const tasks = allTasks.filter(
    (task) =>
      task.status === "blocked" ||
      task.status === "stalled" ||
      task.questions.some((question) => question.status === "open") ||
      task.progressReports.some((report) => report.needsResponse)
  );

  const waitingItems: WaitingItem[] = tasks.flatMap((task) => [
    ...task.questions
      .filter((question) => question.status === "open")
      .map((question) => ({
        id: question.id,
        task,
        kind: "question" as const,
        title: `向 ${questionTarget(question, agents)} 提問`,
        body: question.question,
        targetRole: question.targetRole,
        targetAgentId: question.targetAgentId
      })),
    ...task.progressReports
      .filter((report) => report.needsResponse)
      .map((report) => ({
        id: report.id,
        task,
        kind: "progress" as const,
        title: `等待${label(report.expectedResponderRole ?? "")}回覆`,
        body: `${label(report.workerStatus)} · ${report.summary}`,
        targetRole: report.expectedResponderRole
      }))
  ]);

  const blockedCount = tasks.filter((task) => task.status === "blocked").length;
  const stalledCount = tasks.filter((task) => task.status === "stalled").length;
  const openQuestionCount = waitingItems.filter((item) => item.kind === "question").length;
  const roleCounts = waitingItems.reduce<Record<string, number>>((counts, item) => {
    const key = item.targetAgentId ?? item.targetRole ?? "unassigned";
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>待處理事項</h1>
          <p>查看受阻或停滯的任務、待回覆的問題，以及正在等待誰回覆。</p>
        </div>
        <div className="actions">
          <Link className="button primary" href={"/questions?project="+projectId}>
            <MessageSquareWarning size={16} />
            查看問題收件匣
          </Link>
        </div>
      </section>

      <section className="metrics">
        <div className="metric">
          <span>受阻任務</span>
          <strong>{blockedCount}</strong>
        </div>
        <div className="metric">
          <span>停滯任務</span>
          <strong>{stalledCount}</strong>
        </div>
        <div className="metric">
          <span>待回覆問題</span>
          <strong>{openQuestionCount}</strong>
        </div>
        <div className="metric">
          <span>等待回覆的項目</span>
          <strong>{waitingItems.length}</strong>
        </div>
      </section>

      <section className="grid-two">
        <div className="panel">
          <h2>需要處理的任務</h2>
          <div className="stack">
            {tasks.length === 0 ? <p className="muted">目前沒有受阻、停滯或等待回覆的任務。</p> : null}
            {tasks.map((task) => (
              <TaskCard key={task.id} task={task} agents={agents} />
            ))}
          </div>
        </div>

        <aside className="stack">
          <section className="panel">
            <h2>各負責人的待回覆項目</h2>
            <div className="stack">
              {Object.keys(roleCounts).length === 0 ? <p className="muted">目前沒有待回覆項目。</p> : null}
              {Object.entries(roleCounts).map(([owner, count]) => (
                <Link className="attention-row" href={`/questions?project=${projectId}&owner=${encodeURIComponent(owner)}`} key={owner}>
                  <span>{agentName(agents, owner) ?? owner}</span>
                  <strong>{count}</strong>
                </Link>
              ))}
            </div>
          </section>

          <section className="panel">
            <h2>等待回覆的項目</h2>
            <div className="stack">
              {waitingItems.length === 0 ? <p className="muted">目前沒有待回覆的問題或進度報告。</p> : null}
              {waitingItems.map((item) => (
                <Link className="attention-card" href={`/tasks/${item.task.id}`} key={item.id}>
                  <div className="inline-list">
                    <span className={item.kind === "question" ? "pill status-blocked" : "pill status-stalled"}>
                      {item.kind === "question" ? <MessageSquareWarning size={13} /> : <TimerReset size={13} />}
                      {item.kind === "question" ? "問題" : "進度報告"}
                    </span>
                    {item.targetRole ? <span className="pill">詢問 {label(item.targetRole)}</span> : null}
                    {item.targetAgentId ? <span className="pill">詢問 {agentName(agents, item.targetAgentId)}</span> : null}
                  </div>
                  <strong>{item.title}</strong>
                  <p className="muted">{item.task.title}</p>
                  <p>{item.body}</p>
                </Link>
              ))}
            </div>
          </section>

          <section className="panel subtle-panel">
            <h2>
              <AlertTriangle size={16} /> 處理原則
            </h2>
            <p className="muted">
              測試人員若需釐清實作細節或測試結果，請先詢問工程師並保留在驗測階段。確認不符合需求後再退回開發。
            </p>
          </section>
        </aside>
      </section>
    </>
  );
}
