"use client";
import { label, systemText, stage } from "@/lib/ui-text";


import { useEffect, useMemo, useState } from "react";
import type { Agent, AgentRole, AgentWorkStatus, Task } from "@/lib/types";

type WorkerConsoleProps = {
  agents: Agent[];
  tasks: Task[];
};

type AgentInbox = {
  agent: Agent;
  capacity: {
    used: number;
    limit: number;
    available: number;
  };
  recommendedNextAction: "answer_question" | "resume_current_task" | "claim_available_task" | "wait";
  recommendedReason: string;
  recommendedTaskId?: string;
  recommendedQuestionId?: string;
  currentTasks: Task[];
  availableTasks: Task[];
  queuedTasks: Task[];
  waitingTasks: Task[];
  questions: Array<{
    id: string;
    question: string;
    status: "open" | "answered" | "cancelled";
    askedByAgentId?: string;
    targetRole?: AgentRole;
    targetAgentId?: string;
    createdAt: string;
  }>;
};

type ProgressDraft = {
  workerStatus: Extract<
    AgentWorkStatus,
    | "in_progress"
    | "progress_reported"
    | "waiting_for_pm"
    | "waiting_for_engineer"
    | "waiting_for_human"
    | "waiting_for_qa"
    | "blocked"
    | "completed"
    | "failed"
  >;
  summary: string;
  nextAction: string;
  needsResponse: boolean;
  expectedResponderRole: "" | AgentRole;
  handoffReady: boolean;
  continuationPrompt: string;
};

const progressStatuses: ProgressDraft["workerStatus"][] = [
  "in_progress",
  "progress_reported",
  "waiting_for_pm",
  "waiting_for_engineer",
  "waiting_for_human",
  "waiting_for_qa",
  "blocked",
  "completed",
  "failed"
];

function formatJson(value: unknown) {
  return JSON.stringify(value, null, 2);
}

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(formatJson(body));
  }
  return body;
}

export function WorkerConsole({ agents, tasks }: WorkerConsoleProps) {
  const activeAgents = useMemo(() => agents.filter((agent) => agent.status === "active"), [agents]);
  const [agentId, setAgentId] = useState(activeAgents[0]?.id ?? agents[0]?.id ?? "");
  const [taskId, setTaskId] = useState(tasks[0]?.id ?? "");
  const [availableJson, setAvailableJson] = useState("");
  const [currentJson, setCurrentJson] = useState("");
  const [questionsJson, setQuestionsJson] = useState("");
  const [inbox, setInbox] = useState<AgentInbox | null>(null);
  const [resultJson, setResultJson] = useState("");
  const [bearerToken, setBearerToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [progressDraft, setProgressDraft] = useState<ProgressDraft>({
    workerStatus: "progress_reported",
    summary: "已完成此階段，請依接續工作指示繼續。",
    nextAction: "執行下一個開發步驟，完成後再次回報。",
    needsResponse: false,
    expectedResponderRole: "",
    handoffReady: true,
    continuationPrompt: "請先閱讀任務說明、最新進度、交付項目及待回覆的問題。"
  });

  const selectedAgent = agents.find((agent) => agent.id === agentId);
  const selectedTask = tasks.find((task) => task.id === taskId);

  async function api(path: string, init?: RequestInit) {
    if (!agentId) {
      throw new Error("請先選擇成員。");
    }

    const headers = new Headers(init?.headers);
    headers.set("Content-Type", "application/json");
    if (bearerToken.trim()) {
      headers.set("Authorization", `Bearer ${bearerToken.trim()}`);
    } else {
      headers.set("X-Agent-Id", agentId);
    }

    const response = await fetch(path, {
      ...init,
      headers
    });

    return readJson(response);
  }

  async function refresh(options: { updateResult?: boolean } = {}) {
    const { updateResult = true } = options;
    if (!agentId) {
      return;
    }

    setBusy(true);
    try {
      const [inboxResult, available, current, questions] = await Promise.all([
        api("/api/agents/me/inbox"),
        api("/api/agents/me/tasks/available"),
        api("/api/agents/me/tasks/current"),
        api("/api/agents/me/questions")
      ]);
      setInbox(inboxResult.inbox);
      setAvailableJson(formatJson(available));
      setCurrentJson(formatJson(current));
      setQuestionsJson(formatJson(questions));
      if (updateResult) {
        setResultJson(formatJson({ refreshedAt: new Date().toISOString() }));
      }
    } catch (error) {
      setResultJson(error instanceof Error ? systemText(error.message) : "重新整理失敗");
    } finally {
      setBusy(false);
    }
  }

  async function postTaskAction(action: "acknowledge" | "claim" | "heartbeat" | "progress" | "release") {
    if (!taskId) {
      setResultJson("請先選擇任務。");
      return;
    }

    const bodies = {
      acknowledge: {
        understanding: "我已閱讀任務目標、限制條件、驗收條件及前一階段的交接備註。",
        plan: ["閱讀任務說明", "回報對任務的理解與風險", "從最小可驗證步驟開始"],
        confidence: 0.82,
        blockers: []
      },
      claim: undefined,
      heartbeat: {
        note: "仍在執行，請延長任務租約。"
      },
      progress: {
        ...progressDraft,
        expectedResponderRole: progressDraft.expectedResponderRole || undefined
      },
      release: {
        reason: "模擬執行端已釋出任務，可由其他成員或專案經理接手。"
      }
    } satisfies Record<string, unknown>;

    setBusy(true);
    try {
      const body = bodies[action];
      const result = await api(`/api/tasks/${taskId}/${action}`, {
        method: "POST",
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      setResultJson(formatJson(result));
      await refresh({ updateResult: false });
    } catch (error) {
      setResultJson(error instanceof Error ? systemText(error.message) : `${label(action)}失敗`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  const curlExample = selectedTask
    ? `curl -X POST http://localhost:3000/api/tasks/${selectedTask.id}/progress \\
  -H "Content-Type: application/json" \\
  -H "${bearerToken.trim() ? `Authorization: Bearer ${bearerToken.trim()}` : `X-Agent-Id: ${agentId || "AGENT_ID"}`}" \\
  -d '${JSON.stringify(
    {
      workerStatus: "progress_reported",
      summary: "已完成此階段，無需專案經理回覆。",
      nextAction: "繼續下一個開發步驟。",
      needsResponse: false,
      handoffReady: true,
      continuationPrompt: "請先閱讀最新任務說明與進度報告，再繼續執行。"
    },
    null,
    2
  )}'`
    : "請選擇任務以產生範例。";

  return (
    <section className="grid-two">
      <div className="panel stack">
        <h2>成員收件匣</h2>
        <div className="worker-controls">
          <label className="field">
            <span>成員</span>
            <select value={agentId} onChange={(event) => setAgentId(event.target.value)}>
              {agents.map((agent) => (
                <option value={agent.id} key={agent.id}>
                  {agent.name} ({label(agent.provider)}, {agent.roles.map(label).join("、")})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>任務</span>
            <select value={taskId} onChange={(event) => setTaskId(event.target.value)}>
              {tasks.map((task) => (
                <option value={task.id} key={task.id}>
                  {task.title} ({stage(task.status)})
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="field">
          <span>指定 Bearer 權杖</span>
          <input
            value={bearerToken}
            onChange={(event) => setBearerToken(event.target.value)}
            placeholder="API 權杖（選填）"
          />
        </label>

        <div className="inline-list">
          {selectedAgent?.roles.map((role) => (
            <span className="pill" key={role}>
              {label(role)}
            </span>
          ))}
          {selectedTask ? <span className="pill">P{selectedTask.priority}</span> : null}
          {selectedTask?.currentOwnerRole ? <span className="pill">{label(selectedTask.currentOwnerRole)}</span> : null}
        </div>

        {inbox ? (
          <div className="agent-inbox-summary">
            <div className="metric">
              <span>建議下一步</span>
              <strong className="metric-small">{label(inbox.recommendedNextAction)}</strong>
            </div>
            <div className="metric">
              <span>已用名額／上限</span>
              <strong>
                {inbox.capacity.used}/{inbox.capacity.limit}
              </strong>
            </div>
            <div className="metric">
              <span>目前任務</span>
              <strong>{inbox.currentTasks.length}</strong>
            </div>
            <div className="metric">
              <span>問題</span>
              <strong>{inbox.questions.length}</strong>
            </div>
          </div>
        ) : null}

        {inbox ? (
          <div className="inbox-recommendation">
            <strong>{label(inbox.recommendedNextAction)}</strong>
            <p>{systemText(inbox.recommendedReason)}</p>
            <div className="inline-list">
              {inbox.recommendedTaskId ? <span className="pill">任務 {inbox.recommendedTaskId}</span> : null}
              {inbox.recommendedQuestionId ? <span className="pill">問題 {inbox.recommendedQuestionId}</span> : null}
            </div>
          </div>
        ) : null}

        {inbox ? (
          <div className="inbox-grid">
            <section className="inset-panel panel">
              <h2>目前任務</h2>
              <div className="stack">
                {inbox.currentTasks.length === 0 ? <p className="muted">目前沒有執行中的任務。</p> : null}
                {inbox.currentTasks.map((task) => (
                  <button className="inbox-task-card" key={task.id} type="button" onClick={() => setTaskId(task.id)}>
                    <strong>{task.title}</strong>
                    <span>
                      {stage(task.status)} · P{task.priority}
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <section className="inset-panel panel">
              <h2>可承接任務</h2>
              <div className="stack">
                {inbox.availableTasks.length === 0 ? <p className="muted">目前沒有可承接的任務。</p> : null}
                {inbox.availableTasks.slice(0, 4).map((task) => (
                  <button className="inbox-task-card" key={task.id} type="button" onClick={() => setTaskId(task.id)}>
                    <strong>{task.title}</strong>
                    <span>
                      {stage(task.status)} · P{task.priority}
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <section className="inset-panel panel">
              <h2>指派給我的問題</h2>
              <div className="stack">
                {inbox.questions.length === 0 ? <p className="muted">目前沒有指派給我的問題。</p> : null}
                {inbox.questions.map((question) => (
                  <div className="inbox-question-card" key={question.id}>
                    <strong>{question.question}</strong>
                    <span>
                      {question.targetAgentId ? `詢問 ${question.targetAgentId}` : question.targetRole ? `詢問${label(question.targetRole)}` : "未指派"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
            <section className="inset-panel panel">
              <h2>等待或排隊中的任務</h2>
              <div className="stack">
                {inbox.waitingTasks.length === 0 && inbox.queuedTasks.length === 0 ? (
                  <p className="muted">目前沒有等待或排隊中的任務。</p>
                ) : null}
                {[...inbox.waitingTasks, ...inbox.queuedTasks].map((task) => (
                  <button className="inbox-task-card" key={task.id} type="button" onClick={() => setTaskId(task.id)}>
                    <strong>{task.title}</strong>
                    <span>
                      {stage(task.status)} · P{task.priority}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : null}

        <div className="actions">
          <button className="button" type="button" disabled={busy} onClick={() => refresh()}>
            重新整理
          </button>
          <button className="button" type="button" disabled={busy} onClick={() => postTaskAction("acknowledge")}>
            確認收到
          </button>
          <button className="button" type="button" disabled={busy} onClick={() => postTaskAction("claim")}>
            認領任務
          </button>
          <button className="button" type="button" disabled={busy} onClick={() => postTaskAction("heartbeat")}>
            回報狀態並續約
          </button>
          <button className="button danger" type="button" disabled={busy} onClick={() => postTaskAction("release")}>
            釋出任務
          </button>
        </div>

        <div className="panel inset-panel stack">
          <h2>進度回報內容</h2>
          <div className="worker-controls">
            <label className="field">
              <span>執行狀態</span>
              <select
                value={progressDraft.workerStatus}
                onChange={(event) =>
                  setProgressDraft((draft) => ({
                    ...draft,
                    workerStatus: event.target.value as ProgressDraft["workerStatus"]
                  }))
                }
              >
                {progressStatuses.map((status) => (
                  <option value={status} key={status}>
                    {label(status)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>預期回覆角色</span>
              <select
                value={progressDraft.expectedResponderRole}
                onChange={(event) =>
                  setProgressDraft((draft) => ({
                    ...draft,
                    expectedResponderRole: event.target.value as "" | AgentRole
                  }))
                }
              >
                <option value="">不指定</option>
                <option value="pm">專案經理</option>
                <option value="engineer">工程師</option>
                <option value="qa">測試人員</option>
                <option value="reviewer">審查人員</option>
                <option value="observer">觀察員</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>進度摘要</span>
            <textarea
              value={progressDraft.summary}
              onChange={(event) => setProgressDraft((draft) => ({ ...draft, summary: event.target.value }))}
            />
          </label>
          <label className="field">
            <span>下一步</span>
            <textarea
              value={progressDraft.nextAction}
              onChange={(event) => setProgressDraft((draft) => ({ ...draft, nextAction: event.target.value }))}
            />
          </label>
          <label className="field">
            <span>接續工作指示</span>
            <textarea
              value={progressDraft.continuationPrompt}
              onChange={(event) =>
                setProgressDraft((draft) => ({ ...draft, continuationPrompt: event.target.value }))
              }
            />
          </label>
          <div className="checkbox-grid">
            <label>
              <input
                type="checkbox"
                checked={progressDraft.needsResponse}
                onChange={(event) => setProgressDraft((draft) => ({ ...draft, needsResponse: event.target.checked }))}
              />
              需要回覆
            </label>
            <label>
              <input
                type="checkbox"
                checked={progressDraft.handoffReady}
                onChange={(event) => setProgressDraft((draft) => ({ ...draft, handoffReady: event.target.checked }))}
              />
              可交接
            </label>
          </div>
          <button className="button primary" type="button" disabled={busy} onClick={() => postTaskAction("progress")}>
            送出進度
          </button>
        </div>
      </div>

      <div className="stack">
        <div className="panel">
          <h2>API 規格</h2>
          <p className="muted">
            正式執行端請使用 <code>Authorization: Bearer token</code>。本機主控台也可以使用
            <code>X-Agent-Id</code> 進行測試。
          </p>
          <pre>{curlExample}</pre>
        </div>
        <div className="panel">
          <h2>最新回應</h2>
          <pre>{resultJson || "尚未送出請求。"}</pre>
        </div>
        <div className="panel">
          <h2>可承接任務</h2>
          <pre>{availableJson || "尚無資料。"}</pre>
        </div>
        <div className="panel">
          <h2>目前任務</h2>
          <pre>{currentJson || "尚無資料。"}</pre>
        </div>
        <div className="panel">
          <h2>指派給我的問題</h2>
          <pre>{questionsJson || "尚無資料。"}</pre>
        </div>
      </div>
    </section>
  );
}
