import { requireOperator } from "@/lib/operator";
import {activeProject} from "@/lib/projects";
import { label } from "@/lib/ui-text";
import { redirect } from "next/navigation";
import { createTask, listAgents } from "@/lib/db";
import { lines, optionalString } from "@/lib/form-utils";
import { taskStatusLabels } from "@/lib/workflow";
import type { AgentRole, TaskStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const statuses: TaskStatus[] = ["planning", "discussion", "development", "qa", "acceptance", "blocked"];
const roles: Array<AgentRole | ""> = ["", "pm", "engineer", "qa", "reviewer", "observer"];

async function createTaskAction(formData: FormData) {
  "use server";
  await requireOperator();

  const ownerAgentId = optionalString(formData.get("currentOwnerAgentId"));
  const ownerRole = optionalString(formData.get("currentOwnerRole")) as AgentRole | undefined;

  const task = await createTask({
    projectId:optionalString(formData.get("projectId")),
    title: String(formData.get("title") ?? "").trim(),
    status: String(formData.get("status") ?? "planning") as TaskStatus,
    priority: Number(formData.get("priority") ?? 50),
    currentOwnerAgentId: ownerAgentId,
    currentOwnerRole: ownerRole,
    goal: String(formData.get("goal") ?? "").trim(),
    background: String(formData.get("background") ?? "").trim(),
    requirements: lines(formData.get("requirements")),
    constraints: lines(formData.get("constraints")),
    handoffNotes: lines(formData.get("handoffNotes")),
    acceptanceCriteria: lines(formData.get("acceptanceCriteria"))
  });

  redirect(`/tasks/${task.id}`);
}

export default async function NewTaskPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;

  const agents = await listAgents(projectId);

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>新增任務</h1>
          <p>建立一個具備上下文、驗收標準與負責角色的細節工項。</p>
        </div>
      </section>

      <section className="panel">
        <form className="form" action={createTaskAction}><input type="hidden" name="projectId" value={projectId??""}/>
          <div className="field">
            <label htmlFor="title">任務名稱</label>
            <input id="title" name="title" required placeholder="建立登入 API" />
          </div>

          <div className="grid-two">
            <div className="field">
              <label htmlFor="status">狀態</label>
              <select id="status" name="status" defaultValue="planning">
                {statuses.map((status) => (
                  <option key={status} value={status}>
                    {taskStatusLabels[status]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="priority">優先順序</label>
              <input id="priority" name="priority" type="number" min="0" max="100" defaultValue="50" />
            </div>
          </div>

          <div className="grid-two">
            <div className="field">
              <label htmlFor="currentOwnerRole">負責角色</label>
              <select id="currentOwnerRole" name="currentOwnerRole" defaultValue="">
                {roles.map((role) => (
                  <option key={role || "none"} value={role}>
                    {role ? label(role) : "未指定"}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="currentOwnerAgentId">負責成員</label>
              <select id="currentOwnerAgentId" name="currentOwnerAgentId" defaultValue="">
                <option value="">未指派</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="goal">目標</label>
            <textarea id="goal" name="goal" required placeholder="這個工項要達成的結果" />
          </div>

          <div className="field">
            <label htmlFor="background">背景</label>
            <textarea id="background" name="background" placeholder="為什麼要做這件事、上游脈絡是什麼" />
          </div>

          <div className="grid-two">
            <div className="field">
              <label htmlFor="requirements">需求</label>
              <textarea id="requirements" name="requirements" placeholder={"每行一個需求\n支援電子郵件及密碼登入"} />
            </div>
            <div className="field">
              <label htmlFor="acceptanceCriteria">驗收條件</label>
              <textarea id="acceptanceCriteria" name="acceptanceCriteria" placeholder={"每行一個驗收標準\n密碼錯誤時回傳 401"} />
            </div>
          </div>

          <div className="grid-two">
            <div className="field">
              <label htmlFor="constraints">限制條件</label>
              <textarea id="constraints" name="constraints" placeholder="每行一個限制" />
            </div>
            <div className="field">
              <label htmlFor="handoffNotes">交接備註</label>
              <textarea id="handoffNotes" name="handoffNotes" placeholder="交接給下一位成員的注意事項" />
            </div>
          </div>

          <div className="actions">
            <button className="button primary" type="submit">
              建立任務
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
