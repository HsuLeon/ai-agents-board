import {activeProject} from "@/lib/projects";
import { label, systemText } from "@/lib/ui-text";
import Link from "next/link";
import { BellRing } from "lucide-react";
import { listAgentEvents } from "@/lib/db";
import { formatDateTime } from "@/lib/activity";

export const dynamic = "force-dynamic";

export default async function AgentEventsPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;
  const events = await listAgentEvents({ projectId,limit: 100 });

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>事件紀錄</h1>
          <p>查看 RabbitMQ 的喚醒通知及發送結果，追蹤派工訊息的發送狀態。</p>
        </div>
        <Link className="button" href="/api-docs">
          API 文件
        </Link>
      </section>

      <section className="panel">
        <h2>
          <BellRing size={16} /> 事件發送紀錄
        </h2>
        <div className="stack">
          {events.length === 0 ? <p className="muted">尚無成員事件。</p> : null}
          {events.map((event) => (
            <article className="report-card" key={event.id}>
              <div className="inline-list">
                <span className="pill">{label(event.type)}</span>
                <span className={event.publishStatus === "failed" ? "pill status-blocked" : "pill"}>
                  {label(event.publishStatus)}
                </span>
                {event.targetAgentId ? <span className="pill">成員 {event.targetAgentId}</span> : null}
                {event.targetRole ? <span className="pill">角色 {label(event.targetRole)}</span> : null}
                {event.taskId ? <span className="pill">任務 {event.taskId}</span> : null}
                {event.questionId ? <span className="pill">問題 {event.questionId}</span> : null}
              </div>
              <strong>{systemText(event.reason ?? "喚醒通知")}</strong>
              {event.publishMessage ? <p className="muted">{systemText(event.publishMessage)}</p> : null}
              <time dateTime={event.createdAt}>{formatDateTime(event.createdAt)}</time>
              <pre>{JSON.stringify(event.payload, null, 2)}</pre>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
