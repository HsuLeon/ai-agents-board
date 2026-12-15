import {activeProject} from "@/lib/projects";
import { BotFace } from "@/components/chat-bots";
import { label } from "@/lib/ui-text";
import { formatDateTime } from "@/lib/activity";
import Link from "next/link";
import { Bot, PauseCircle, Plus, UserRoundCheck } from "lucide-react";
import { listAgents, listTasks } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function AgentsPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;

  const [agents, tasks] = await Promise.all([listAgents(projectId), listTasks(projectId)]);

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>成員管理</h1>
          <p>設定模型來源、角色、工具權限、啟用狀態及可同時執行的任務數。</p>
        </div>
        <Link className="button primary" href={"/agents/new"+(projectId?"?project="+projectId:"")}>
          <Plus size={16} />
          新增成員
        </Link>
      </section>

      <section className="agent-list">
        {agents.map((agent) => {
          const ownedTasks = tasks.filter((task) => task.currentOwnerAgentId === agent.id);
          const Icon = agent.status === "active" ? UserRoundCheck : agent.status === "paused" ? PauseCircle : Bot;

          return (
            <article className="agent-row" key={agent.id}>
              <div className="agent-name">
                <span className={"avatar "+agent.roles[0]}><BotFace role={agent.roles[0]} size={34}/></span>
                <div><h2>{agent.name}</h2>
                  <p className="muted">{label(agent.provider)} {agent.provider==="ollama"&&agent.ollamaHost} {agent.model || (["claude","codex"].includes(agent.provider) ? "· 自動選擇":"")}</p>
                </div>
              </div>
              <div className="stack">
                <div className="inline-list">
                  {agent.roles.map((role) => (
                    <span className="pill" key={role}>
                      {label(role)}
                    </span>
                  ))}
                </div>
                <div className="inline-list">
                  {agent.capabilities.filter(c=>!c.startsWith("board:")).map((capability) => (
                    <span className="pill" key={capability}>
                      {capability}
                    </span>
                  ))}
                </div>
              </div>
              <div className="stack">
                <span className="inline-list">
                  <Icon size={16} />
                  {label(agent.status)}
                </span>
                <span className="muted">{agent.hasApiToken ? "已啟用 API 權杖" : "未設定 API 權杖"}</span>
                {agent.tokenLastUsedAt ? <span className="muted">上次使用 {formatDateTime(agent.tokenLastUsedAt)}</span> : null}
                <span className="muted">負責 {ownedTasks.length} 項任務</span>
              </div>
              <div className="stack agent-actions">
                {["codex","claude","ollama"].includes(agent.provider) && <Link className="button primary" href={"/?agent="+agent.id+"&project="+agent.projectId}>模型與工具權限</Link>}
                <Link className="button" href={`/agents/${agent.id}/edit`}>
                  編輯與連線
                </Link>
              </div>
            </article>
          );
        })}
      </section>
    </>
  );
}
