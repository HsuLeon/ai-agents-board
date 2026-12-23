"use client";
import { label, systemText } from "@/lib/ui-text";


import { useMemo, useState } from "react";
import { PlugZap } from "lucide-react";
import type { Agent, AgentRole, Task } from "@/lib/types";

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

type TestState =
  | { status: "idle" }
  | { status: "success"; inbox: AgentInbox }
  | { status: "error"; message: string };

type AgentConnectionTestProps = {
  agentId: string;
  initialToken?: string;
};

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof body?.error === "string" ? body.error : JSON.stringify(body, null, 2);
    throw new Error(message || `請求失敗，狀態碼 ${response.status}`);
  }
  return body as { inbox: AgentInbox };
}

export function AgentConnectionTest({ agentId, initialToken = "" }: AgentConnectionTestProps) {
  const [token, setToken] = useState(initialToken);
  const [testState, setTestState] = useState<TestState>({ status: "idle" });
  const [busy, setBusy] = useState(false);

  const canTest = useMemo(() => token.trim().length > 0, [token]);

  async function testConnection() {
    if (!canTest) {
      setTestState({ status: "error", message: "請先貼上成員權杖，再測試連線。" });
      return;
    }

    setBusy(true);
    setTestState({ status: "idle" });
    try {
      const result = await fetch("/api/agents/me/inbox", {
        headers: {
          Authorization: `Bearer ${token.trim()}`
        }
      }).then(readJson);

      if (result.inbox.agent.id !== agentId) {
        setTestState({
          status: "error",
          message: `權杖所屬的成員為 ${result.inbox.agent.id}，目前編輯的成員為 ${agentId}.`
        });
        return;
      }

      setTestState({ status: "success", inbox: result.inbox });
    } catch (error) {
      setTestState({
        status: "error",
        message: error instanceof Error ? error.message : "連線測試失敗。"
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel stack">
      <h2>
        <PlugZap size={16} /> 連線測試
      </h2>
      <p className="muted">
        使用 Bearer 權杖呼叫 <code>/api/agents/me/inbox</code>，確認成員能通過驗證並讀取工作佇列。
      </p>
      <label className="field" htmlFor="connection-test-token">
        <span>成員權杖</span>
        <input
          type="password" autoComplete="off" id="connection-test-token"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="請貼上重設後顯示的權杖"
        />
      </label>
      <div className="actions">
        <button className="button primary" type="button" disabled={busy} onClick={testConnection}>
          {busy ? "測試中…" : "測試連線"}
        </button>
      </div>

      {testState.status === "success" ? (
        <div className="connection-result connection-result-ok">
          <strong>已連線至 {testState.inbox.agent.name}</strong>
          <div className="connection-grid">
            <div>
              <span className="muted">已用名額／上限</span>
              <strong>
                {testState.inbox.capacity.used}/{testState.inbox.capacity.limit}
              </strong>
            </div>
            <div>
              <span className="muted">建議下一步</span>
              <strong>{label(testState.inbox.recommendedNextAction)}</strong>
            </div>
            <div>
              <span className="muted">目前任務</span>
              <strong>{testState.inbox.currentTasks.length}</strong>
            </div>
            <div>
              <span className="muted">待回覆問題</span>
              <strong>{testState.inbox.questions.length}</strong>
            </div>
          </div>
          <p>{systemText(testState.inbox.recommendedReason)}</p>
        </div>
      ) : null}

      {testState.status === "error" ? (
        <div className="connection-result connection-result-error">
          <strong>連線失敗</strong>
          <p>{systemText(testState.message)}</p>
        </div>
      ) : null}
    </section>
  );
}
