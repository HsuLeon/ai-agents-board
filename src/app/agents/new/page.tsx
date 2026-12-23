import { requireOperator } from "@/lib/operator";
import {activeProject} from "@/lib/projects";
import { label } from "@/lib/ui-text";
import {hostSettings} from "@/lib/admin-ollama";
import { boardCapabilities } from "@/lib/dispatch";
import { AdminModel, AdminRoles } from "@/components/model-settings";
import { redirect } from "next/navigation";
import { createAgent } from "@/lib/db";
import { checkedValues, lines, optionalString } from "@/lib/form-utils";
import { provisionRabbitMqForAgent } from "@/lib/rabbitmq";
import type { AgentProvider, AgentRole, AgentStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const providers: AgentProvider[] = ["codex", "claude", "ollama", "openclaw", "manual", "other"];
const statuses: AgentStatus[] = ["active", "paused", "disabled"];

async function createAgentAction(formData: FormData) {
  "use server";
  await requireOperator();

  const selectedRoles = checkedValues(formData, "roles") as AgentRole[];
  const agent = await createAgent({
    projectId:optionalString(formData.get("projectId")),
    name: String(formData.get("name") ?? "").trim(),
    model: optionalString(formData.get("model")),
    provider: String(formData.get("provider") ?? "other") as AgentProvider,
    status: String(formData.get("status") ?? "active") as AgentStatus,
    roles: selectedRoles.length > 0 ? selectedRoles : ["observer"],
    capabilities: [...new Set(lines(formData.get("capabilities")).filter(c=>!c.startsWith("board:"))),
        ...await hostSettings(formData),
        ...boardCapabilities(String(formData.get("toolMode")),checkedValues(formData,"tools"))],
    maxConcurrentTasks: Number(formData.get("maxConcurrentTasks") ?? 1),
    notes: optionalString(formData.get("notes"))
  });

  let target = `/agents/${agent.id}/edit`;
  try {
    const rabbitmq = await provisionRabbitMqForAgent(agent);
    target = `/agents/${agent.id}/edit?rabbitmqStatus=${encodeURIComponent(rabbitmq.status)}&rabbitmqMessage=${encodeURIComponent(rabbitmq.message)}`;
  } catch (error) {
    target = `/agents/${agent.id}/edit?error=${encodeURIComponent(error instanceof Error ? error.message : "無法建立 RabbitMQ 佇列")}`;
  }

  redirect(target);
}

export default async function NewAgentPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>新增成員</h1>
          <p>設定新成員的模型來源、角色、技能及任務上限。</p>
        </div>
      </section>

      <section className="panel">
        <form className="form" action={createAgentAction}><input type="hidden" name="projectId" value={projectId??""}/>
          <div className="field">
            <label htmlFor="name">名稱</label>
            <input id="name" name="name" required placeholder="例如：Kai" />
          </div>

          <div className="grid-two">
            <AdminModel providers={providers} initial="codex"/>
            <div className="field">
              <label htmlFor="status">狀態</label>
              <select id="status" name="status" defaultValue="active">
                {statuses.map((status) => (
                  <option key={status} value={status}>
                    {label(status)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <AdminRoles caps={[]} initial={["engineer"]}/>

          <div className="field">
            <label htmlFor="capabilities">技能標籤（每行一項）</label>
            <textarea id="capabilities" name="capabilities" placeholder={"typescript\nreact\napi\ntests"} />
          </div>

          <div className="field">
            <label htmlFor="maxConcurrentTasks">同時執行的任務上限</label>
            <input id="maxConcurrentTasks" name="maxConcurrentTasks" type="number" min="1" defaultValue="1" />
          </div>

          <div className="field">
            <label htmlFor="notes">角色指示</label>
            <textarea id="notes" name="notes" placeholder="請說明成員的職責及工作方式。" />
          </div>

          <div className="actions">
            <button className="button primary" type="submit">
              建立成員
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
