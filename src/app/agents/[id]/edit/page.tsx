import { label, systemText } from "@/lib/ui-text";
import { formatDateTime } from "@/lib/activity";
import {hostSettings} from "@/lib/admin-ollama";
import { boardCapabilities } from "@/lib/dispatch";
import { AdminModel, AdminRoles } from "@/components/model-settings";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { BookOpenCheck, KeyRound, PlugZap, SquareTerminal } from "lucide-react";
import { AgentConnectionTest } from "@/components/agent-connection-test";
import { deleteAgent, getAgent, getAgentDeletionBlockers, resetAgentToken, updateAgent } from "@/lib/db";
import { checkedValues, lines, optionalString } from "@/lib/form-utils";
import { agentWakeQueueName, deprovisionRabbitMqForAgent, provisionRabbitMqForAgent } from "@/lib/rabbitmq";
import type { AgentProvider, AgentRole, AgentStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const providers: AgentProvider[] = ["codex", "claude", "ollama", "openclaw", "manual", "other"];
const statuses: AgentStatus[] = ["active", "paused", "disabled"];

export default async function EditAgentPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string; rabbitmqStatus?: string; rabbitmqMessage?: string; error?: string }>;
}) {
  const { id } = await params;
  const { token, rabbitmqStatus, rabbitmqMessage, error } = await searchParams;
  const agent = await getAgent(id);
  if (!agent) {
    notFound();
  }
  const deletionBlockers = await getAgentDeletionBlockers(id);
  const apiBaseUrl = process.env.NEXT_PUBLIC_AAB_BASE_URL ?? "http://localhost:3000";
  const rabbitMqQueueName = agentWakeQueueName(agent.id);
  const tokenPlaceholder = token ?? "<agent-token>";
  const envExample = `AAB_BASE_URL=${apiBaseUrl}
AAB_AGENT_ID=${agent.id}
AAB_AGENT_TOKEN=${tokenPlaceholder}`;
  const powershellExample = `$env:AAB_BASE_URL="${apiBaseUrl}"
$env:AAB_AGENT_ID="${agent.id}"
$env:AAB_AGENT_TOKEN="${tokenPlaceholder}"`;
  const inboxCurlExample = `curl ${apiBaseUrl}/api/agents/me/inbox \\
  -H "Authorization: Bearer ${tokenPlaceholder}"`;
  const inboxPowerShellExample = `Invoke-RestMethod \`
  -Uri "${apiBaseUrl}/api/agents/me/inbox" \`
  -Headers @{ Authorization = "Bearer ${tokenPlaceholder}" }`;

  async function updateAgentAction(formData: FormData) {
    "use server";

    const selectedRoles = checkedValues(formData, "roles") as AgentRole[];
    await updateAgent(id, {
      name: String(formData.get("name") ?? "").trim(),
      model: optionalString(formData.get("model")),
      provider: String(formData.get("provider") ?? "other") as AgentProvider,
      status: String(formData.get("status") ?? "active") as AgentStatus,
      roles: selectedRoles.length > 0 ? selectedRoles : ["observer"],
      capabilities: [...new Set(lines(formData.get("capabilities")).filter(c=>!c.startsWith("board:"))),
        ...await hostSettings(formData,await getAgent(id)),
        ...boardCapabilities(String(formData.get("toolMode")),checkedValues(formData,"tools"))],
      maxConcurrentTasks: Number(formData.get("maxConcurrentTasks") ?? 1),
      notes: optionalString(formData.get("notes"))
    });

    redirect("/agents");
  }

  async function resetTokenAction() {
    "use server";

    const newToken = await resetAgentToken(id);
    redirect(`/agents/${id}/edit?token=${encodeURIComponent(newToken)}`);
  }

  async function provisionRabbitMqAction() {
    "use server";

    const currentAgent = await getAgent(id);
    if (!currentAgent) {
      redirect("/agents");
    }

    let target = `/agents/${id}/edit`;
    try {
      const result = await provisionRabbitMqForAgent(currentAgent);
      target = `/agents/${id}/edit?rabbitmqStatus=${encodeURIComponent(result.status)}&rabbitmqMessage=${encodeURIComponent(result.message)}`;
    } catch (provisionError) {
      target = `/agents/${id}/edit?error=${encodeURIComponent(provisionError instanceof Error ? provisionError.message : "無法建立 RabbitMQ 佇列")}`;
    }

    redirect(target);
  }

  async function deprovisionRabbitMqAction() {
    "use server";

    const currentAgent = await getAgent(id);
    if (!currentAgent) {
      redirect("/agents");
    }

    let target = `/agents/${id}/edit`;
    try {
      const result = await deprovisionRabbitMqForAgent(currentAgent);
      target = `/agents/${id}/edit?rabbitmqStatus=${encodeURIComponent(result.status)}&rabbitmqMessage=${encodeURIComponent(result.message)}`;
    } catch (deprovisionError) {
      target = `/agents/${id}/edit?error=${encodeURIComponent(deprovisionError instanceof Error ? deprovisionError.message : "無法移除 RabbitMQ 佇列")}`;
    }

    redirect(target);
  }

  async function deleteAgentAction(formData: FormData) {
    "use server";

    if (String(formData.get("confirmDelete") ?? "").trim() !== id) {
      redirect(`/agents/${id}/edit?error=${encodeURIComponent("請輸入完整的成員 ID 以確認刪除。")}`);
    }

    const currentAgent = await getAgent(id);
    if (!currentAgent) {
      redirect("/agents");
    }

    let target = "/agents";
    try {
      await deprovisionRabbitMqForAgent(currentAgent);
      await deleteAgent(id);
    } catch (deleteError) {
      target = `/agents/${id}/edit?error=${encodeURIComponent(deleteError instanceof Error ? deleteError.message : "無法刪除成員")}`;
    }

    redirect(target);
  }

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>編輯成員</h1>
          <p>{agent.name}</p>
        </div>
      </section>

      <section className="grid-two">
        <div className="panel">
          <form className="form" action={updateAgentAction}>
            <div className="field">
              <label htmlFor="name">名稱</label>
              <input id="name" name="name" required defaultValue={agent.name} />
            </div>

            <div className="grid-two">
              <AdminModel providers={providers} initial={agent.provider} model={agent.model} host={agent.ollamaHost}/>
              <div className="field">
                <label htmlFor="status">狀態</label>
                <select id="status" name="status" defaultValue={agent.status}>
                  {statuses.map((status) => (
                    <option key={status} value={status}>
                      {label(status)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <AdminRoles caps={agent.capabilities} initial={agent.roles}/>

          <div className="field">
              <label htmlFor="capabilities">技能標籤（每行一項）</label>
              <textarea id="capabilities" name="capabilities" defaultValue={agent.capabilities.filter(c=>!c.startsWith("board:")).join("\n")} />
            </div>

            <div className="field">
              <label htmlFor="maxConcurrentTasks">同時執行的任務上限</label>
              <input
                id="maxConcurrentTasks"
                name="maxConcurrentTasks"
                type="number"
                min="1"
                defaultValue={agent.maxConcurrentTasks}
              />
            </div>

            <div className="field">
              <label htmlFor="notes">角色指示</label>
              <textarea id="notes" name="notes" defaultValue={agent.notes ?? ""} />
            </div>

            <div className="actions">
              <button className="button primary" type="submit">
                儲存設定
              </button>
            </div>
          </form>
        </div>

        <aside className="stack">
          {error ? <div className="connection-result connection-result-error">{systemText(error)}</div> : null}
          {rabbitmqStatus ? (
            <div className="connection-result connection-result-ok">
              <strong>RabbitMQ {label(rabbitmqStatus ?? "")}</strong>
              <p>{systemText(rabbitmqMessage)}</p>
            </div>
          ) : null}

          <section className="panel stack">
            <h2>
              <KeyRound size={16} /> API 權杖
            </h2>
            <p className="muted">
              執行端 API 支援 <code>Authorization: Bearer token</code>。重設後只會顯示一次完整權杖。
            </p>
            <div className="inline-list">
              <span className="pill">{agent.hasApiToken ? "已啟用權杖" : "未設定權杖"}</span>
              {agent.tokenLastUsedAt ? <span className="pill">上次使用 {formatDateTime(agent.tokenLastUsedAt)}</span> : null}
            </div>
            {token ? (
              <div className="field">
                <label htmlFor="api-token">新權杖</label>
                <textarea id="api-token" readOnly value={token} />
              </div>
            ) : (
              <p className="muted">重設後會產生新的權杖，請立即複製並妥善保存。</p>
            )}
            <form action={resetTokenAction}>
              <button className="button danger" type="submit">
                重設 API 權杖
              </button>
            </form>
          </section>

          <section className="panel stack">
            <h2>
              <PlugZap size={16} /> 連線設定
            </h2>
            <div className="connection-grid">
              <div>
                <span className="muted">成員 ID</span>
                <strong>{agent.id}</strong>
              </div>
              <div>
                <span className="muted">API 基底網址</span>
                <strong>{apiBaseUrl}</strong>
              </div>
            </div>
            <div className="inline-list">
              {agent.roles.map((role) => (
                <span className="pill" key={role}>
                  {label(role)}
                </span>
              ))}
              {agent.capabilities.filter(c=>!c.startsWith("board:")).map((capability) => (
                <span className="pill" key={capability}>
                  {capability}
                </span>
              ))}
            </div>

            <div>
              <strong>.env</strong>
              <pre>{envExample}</pre>
            </div>
            <div>
              <strong>PowerShell</strong>
              <pre>{powershellExample}</pre>
            </div>
            <div>
              <strong>收件匣 API</strong>
              <pre>{inboxCurlExample}</pre>
              <pre>{inboxPowerShellExample}</pre>
            </div>
          </section>

          <AgentConnectionTest agentId={agent.id} initialToken={token} />

          <section className="panel stack">
            <h2>
              <PlugZap size={16} /> RabbitMQ 佇列
            </h2>
            <p className="muted">
              RabbitMQ 只負責發送喚醒通知。介接程式收到通知後，必須讀取 <code>/api/agents/me/inbox</code> 以取得最新任務。
            </p>
            <div className="connection-grid">
              <div>
                <span className="muted">佇列</span>
                <strong>{rabbitMqQueueName}</strong>
              </div>
              <div>
                <span className="muted">路由鍵</span>
                <strong>agent.{agent.id}</strong>
              </div>
            </div>
            <div className="actions">
              <form action={provisionRabbitMqAction}>
                <button className="button" type="submit">
                  建立佇列
                </button>
              </form>
              <form action={deprovisionRabbitMqAction}>
                <button className="button danger" type="submit">
                  刪除佇列
                </button>
              </form>
            </div>
          </section>

          <section className="panel stack">
            <h2>
              <SquareTerminal size={16} /> 測試工具
            </h2>
            <div className="actions">
              <Link className="button" href="/worker">
                執行端收件匣
              </Link>
              <Link className="button" href="/api-docs">
                <BookOpenCheck size={16} />
                API 文件
              </Link>
            </div>
          </section>

          <section className="panel stack">
            <h2>刪除成員</h2>
            <p className="muted">
              刪除成員時會先移除對應的 RabbitMQ 佇列。仍有有效任務租約的成員無法刪除。
            </p>
            {deletionBlockers.length > 0 ? (
              <div className="connection-result connection-result-error">
                <strong>暫時無法刪除</strong>
                <p>{deletionBlockers.length} 筆有效的任務租約需先釋出或重新指派。</p>
              </div>
            ) : null}
            <form className="form" action={deleteAgentAction}>
              <label className="field" htmlFor="confirmDelete">
                <span>輸入成員 ID 以確認刪除</span>
                <input id="confirmDelete" name="confirmDelete" placeholder={agent.id} />
              </label>
              <button className="button danger" type="submit" disabled={deletionBlockers.length > 0}>
                刪除成員及佇列
              </button>
            </form>
          </section>
        </aside>
      </section>
    </>
  );
}
