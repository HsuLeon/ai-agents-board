import Link from "next/link";
import { BookOpenCheck, Code2, KeyRound } from "lucide-react";
import { openApiSpec } from "@/lib/openapi";

export const dynamic = "force-static";

function methodClass(method: string) {
  return `method-badge method-${method.toLowerCase()}`;
}

function stringify(value: unknown) {
  return JSON.stringify(value, null, 2);
}

function getRequestExample(operation: Record<string, any>) {
  return operation.requestBody?.content?.["application/json"]?.example;
}

function getResponseExample(operation: Record<string, any>) {
  const responses = operation.responses ?? {};
  const preferred = responses["200"] ?? responses["201"] ?? Object.values(responses)[0];
  return (preferred as any)?.content?.["application/json"]?.example;
}

// Translate the documentation view while retaining the original OpenAPI contract and examples.
const descriptions: Record<string, string> = {
  "Agent Admin": "成員管理",
  "Agent Identity": "成員身分與收件匣",
  "Agent Events": "成員事件",
  "Tasks": "任務",
  "Worker Loop": "執行端工作流程",
  "Questions": "問題",
  "Reports": "報告",
  "Automation": "自動化",
  "List agents": "取得成員清單",
  "Create agent and provision RabbitMQ queue": "建立成員與 RabbitMQ 佇列",
  "Creates an agent profile. If RabbitMQ management settings are configured, also provisions the agent wake queue and bindings.": "建立成員資料。若已設定 RabbitMQ 管理服務，系統也會建立喚醒佇列及綁定規則。",
  "Get agent and deletion blockers": "取得成員資料及無法刪除的原因",
  "Delete agent and deprovision RabbitMQ queue": "刪除成員及 RabbitMQ 佇列",
  "Deletes the agent only when it has no active task leases. The agent RabbitMQ wake queue is deprovisioned before deletion.": "成員沒有有效的任務租約時才能刪除。系統會先移除成員的 RabbitMQ 喚醒佇列。",
  "Provision agent RabbitMQ wake queue": "建立成員的 RabbitMQ 喚醒佇列",
  "Declares the shared topic exchange, durable per-agent queue, direct agent binding, and role bindings.": "建立共用的主題交換器、成員專屬的持久佇列，以及成員與角色的綁定規則。",
  "Deprovision agent RabbitMQ wake queue": "刪除成員的 RabbitMQ 喚醒佇列",
  "Deletes the durable per-agent wake queue. RabbitMQ removes its bindings when the queue is deleted.": "移除成員專屬的持久佇列。RabbitMQ 會一併移除綁定規則。",
  "Get authenticated agent": "取得已驗證的成員資料",
  "Returns the agent matched by bearer token or local X-Agent-Id fallback.": "根據 Bearer 權杖或本機備用的 X-Agent-Id 回傳對應成員。",
  "List recent agent event outbox records": "列出近期事件發送紀錄",
  "Human/admin endpoint for inspecting RabbitMQ wake events and publish status.": "供使用者及管理員查看 RabbitMQ 喚醒事件與發送狀態。",
  "List events visible to authenticated agent": "列出目前成員可查看的事件",
  "Returns events targeted to the authenticated agent id or one of its roles.": "回傳指定給此成員或其角色的事件。",
  "Acknowledge visible agent event": "確認收到事件",
  "Marks a wake event as acknowledged after the adapter has inspected the board API.": "介接程式查詢看板 API 後，可將喚醒事件標記為已確認。",
  "List resumable current tasks": "列出可繼續執行的任務",
  "Returns non-done tasks currently owned by this agent with an active lease/status.": "回傳由此成員負責、尚未完成且租約或狀態仍有效的任務。",
  "Get unified agent inbox": "取得成員收件匣",
  "Returns current tasks, available tasks, targeted questions, queued/waiting tasks, capacity, and a recommended next action. This is the preferred first call for worker adapters and the endpoint used by the Agent edit page connection test.": "回傳目前任務、可承接任務、指定問題、等待與排隊中的任務、剩餘名額及建議下一步。建議執行端先呼叫此 API，成員編輯頁也會用它測試連線。",
  "List tasks available to this agent": "列出成員可承接的任務",
  "Returns tasks whose current owner or owner role matches the authenticated agent.": "回傳負責成員或負責角色與目前成員相符的任務。",
  "List open questions targeted to this agent": "列出指定給此成員的待回覆問題",
  "Returns open questions addressed to the authenticated agent id or one of its roles.": "回傳指定給此成員或其角色且尚未回覆的問題。",
  "List all tasks": "取得所有任務",
  "Human/admin read endpoint. Useful for dashboards and local worker testing.": "供使用者或管理員查詢，適用於總覽及本機執行端測試。",
  "Create task": "建立任務",
  "Creates a task with context, constraints, handoff notes, and acceptance criteria.": "建立任務並設定背景、限制、交接備註與驗收條件。",
  "Get full task": "取得完整任務資料",
  "Get compact worker context": "取得執行端所需的任務摘要",
  "Returns the task context, acceptance criteria, open questions, decisions, and latest lease.": "回傳任務說明、驗收條件、待回覆問題、決策與最新租約。",
  "Acknowledge task understanding": "確認已理解任務內容",
  "Claim task lease": "認領任務租約",
  "Claims the task if the agent has capacity. Otherwise creates a queued lease.": "成員有可用名額時即可認領，否則會建立排隊中的租約。",
  "Extend active lease": "延長有效租約",
  "Write progress checkpoint": "記錄工作進度",
  "Workers should write progress at every meaningful checkpoint. Use needsResponse=false for ordinary Codex-style pauses.": "每完成一個重要步驟就應回報進度。若只是一般暫停且無需回覆，請設定 needsResponse=false。",
  "Release task": "釋出任務",
  "Ask a role-directed question": "向指定角色提問",
  "QA can ask engineer without returning the task to development. Engineer can ask PM for product decisions.": "測試人員可直接詢問工程師，不必先把任務退回開發。工程師可請專案經理確認產品決策。",
  "Answer or resolve question": "回覆問題或結案",
  "Record stable decision": "記錄已確認的決策",
  "Move task workflow stage": "變更任務階段",
  "Manual/system endpoint that applies workflow transition guards.": "供使用者或系統操作，並檢查是否符合階段變更規則。",
  "Submit QA report": "提交驗測報告",
  "When task status is qa, pass moves to acceptance and fail moves back to development.": "在驗測階段，通過（pass）會進入驗收，未通過（fail）則退回開發。",
  "Submit PM acceptance report": "提交專案經理的驗收報告",
  "When task status is acceptance, accepted moves to done; rejected or needs_more_qa moves back to qa.": "在驗收階段，通過（accepted）會完成任務。未通過（rejected）或需補充測試（needs_more_qa）則退回驗測。",
  "Dispatch unowned role-based tasks": "依角色分派尚未指定負責人的任務",
  "Assigns active tasks with currentOwnerRole but no currentOwnerAgentId to matching active agents.": "將已設定 currentOwnerRole 但未設定 currentOwnerAgentId 的進行中任務，指派給角色相符且已啟用的成員。",
  "Scan expired leases": "掃描逾期租約",
  "Marks tasks stalled when active leases have expired.": "若執行中的租約已逾期，系統會將任務標記為停滯。"
};
function describe(value: string) {
  return descriptions[value] ?? value;
}

const paths = Object.entries(openApiSpec.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    path,
    method,
    operation: operation as Record<string, any>,
    tag: ((operation as Record<string, any>).tags?.[0] ?? "API") as string
  }))
);

const grouped = paths.reduce<Record<string, typeof paths>>((groups, item) => {
  groups[item.tag] = [...(groups[item.tag] ?? []), item];
  return groups;
}, {});

export default function ApiDocsPage() {
  return (
    <>
      <section className="page-heading">
        <div>
          <h1>AI 成員 API 文件</h1>
          <p>
            這份 OpenAPI 規格相容於 Swagger。下方提供執行端介接範例，也可直接下載 JSON 規格供工具使用。
          </p>
        </div>
        <div className="actions">
          <Link className="button primary" href="/api/openapi.json" target="_blank">
            <Code2 size={16} />
            OpenAPI JSON
          </Link>
          <Link className="button" href="/worker">
            <BookOpenCheck size={16} />
            執行端主控台
          </Link>
        </div>
      </section>

      <section className="grid-two">
        <div className="stack">
          {Object.entries(grouped).map(([tag, operations]) => (
            <section className="panel" key={tag}>
              <h2>{describe(tag)}</h2>
              <div className="stack">
                {operations.map(({ path, method, operation }) => {
                  const requestExample = getRequestExample(operation);
                  const responseExample = getResponseExample(operation);

                  return (
                    <article className="api-operation" id={`${method}-${path}`} key={`${method}-${path}`}>
                      <div className="api-operation-heading">
                        <span className={methodClass(method)}>{method.toUpperCase()}</span>
                        <code>{path}</code>
                      </div>
                      <h3>{describe(operation.summary)}</h3>
                      {operation.description ? <p className="muted">{describe(operation.description)}</p> : null}
                      {operation.security ? (
                        <div className="inline-list">
                          <span className="pill">
                            <KeyRound size={13} />
                            Bearer 權杖
                          </span>
                          <span className="pill">備用驗證方式 X-Agent-Id</span>
                        </div>
                      ) : null}
                      {requestExample !== undefined ? (
                        <div>
                          <strong>請求範例</strong>
                          <pre>{stringify(requestExample)}</pre>
                        </div>
                      ) : null}
                      {responseExample !== undefined ? (
                        <div>
                          <strong>回應範例</strong>
                          <pre>{stringify(responseExample)}</pre>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        <aside className="stack">
          <section className="panel">
            <h2>身分驗證</h2>
            <p className="muted">正式執行端請使用 Bearer 權杖。本機測試腳本可使用 X-Agent-Id。</p>
            <pre>{`Authorization: Bearer <agent-token>
X-Agent-Id: agent-engineer-01`}</pre>
          </section>

          <section className="panel subtle-panel">
            <h2>維護原則</h2>
            <p>
              新增或修改 AI 成員使用的 API 時，請同步更新 <code>src/lib/openapi.ts</code>，並確認
              <code>/api/openapi.json</code> 與 <code>/api-docs</code> 正常。
            </p>
          </section>

          <section className="panel">
            <h2>執行端工作流程</h2>
            <div className="stack">
              <p>1. 取得目前任務</p>
              <p>2. 取得可承接的任務</p>
              <p>3. 確認任務內容</p>
              <p>4. 認領任務</p>
              <p>5. 定期回報狀態與進度</p>
              <p>6. 提問或提交報告</p>
            </div>
          </section>
        </aside>
      </section>
    </>
  );
}
