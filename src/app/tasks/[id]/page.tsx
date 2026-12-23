import { managedTask } from "@/lib/board-write";
import {transitionSchema} from "@/lib/board-input";
import { requireOperator } from "@/lib/operator";
import { label } from "@/lib/ui-text";
import { notFound } from "next/navigation";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { CheckCircle2, ClipboardCheck, GitBranch, MessageSquarePlus, Pencil, ShieldCheck } from "lucide-react";
import { StatusPill } from "@/components/status-pill";
import {
  addAcceptanceCriterion,
  addTaskDecision,
  addTaskQuestion,
  answerTaskQuestion,
  getAgent,
  getTask,
  setAcceptanceCriterionChecked,
  submitAcceptanceReport,
  submitQaReport,
  transitionTask
} from "@/lib/db";
import { optionalString, lines } from "@/lib/form-utils";
import { formatDateTime, taskActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { DispatchNote, ReportText } from "@/components/rich-text";
import { allowedTransitions, taskStatusLabels } from "@/lib/workflow";
import type { AgentRole, TaskStatus } from "@/lib/types";

export default async function TaskDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [task,link] = await Promise.all([getTask(id),prisma.task.findUnique({where:{id},select:{roomId:true}})]);
  if (!task) {
    notFound();
  }

  const managed=managedTask(task);
  const revision=task.revision;
  const owner = task.currentOwnerAgentId ? await getAgent(task.currentOwnerAgentId) : undefined;
  const nextStatuses = allowedTransitions[task.status];
  const activity = taskActivity(task);
  const openQuestions = task.questions.filter((question) => question.status === "open");
  const resolvedQuestions = task.questions.filter((question) => question.status !== "open");
  const latestProgress = task.progressReports[task.progressReports.length - 1];
  const latestLease = task.leases[task.leases.length - 1];

  async function transitionAction(formData: FormData) {
    "use server";
    await requireOperator();

    await transitionTask({
      taskId: id,
      revision,
      toStatus: transitionSchema.shape.toStatus.parse(formData.get("toStatus")),
      reason: optionalString(formData.get("reason")),
      requestedChanges: lines(formData.get("requestedChanges")),
      actorType: "human"
    });

    revalidatePath(`/tasks/${id}`);
    revalidatePath("/board");
    revalidatePath("/blocked");
  }

  async function addCriterionAction(formData: FormData) {
    "use server";
    await requireOperator();

    const description = String(formData.get("description") ?? "").trim();
    if (description) {
      await addAcceptanceCriterion(id, description);
      revalidatePath(`/tasks/${id}`);
    }
  }

  async function toggleCriterionAction(formData: FormData) {
    "use server";
    await requireOperator();

    const criterionId = String(formData.get("criterionId") ?? "");
    const checked = String(formData.get("checked") ?? "") === "true";
    if (criterionId) {
      await setAcceptanceCriterionChecked(id,criterionId, checked);
      revalidatePath(`/tasks/${id}`);
    }
  }

  async function addQuestionAction(formData: FormData) {
    "use server";
    await requireOperator();

    const question = String(formData.get("question") ?? "").trim();
    const targetRole = optionalString(formData.get("targetRole")) as AgentRole | undefined;
    const targetAgentId = optionalString(formData.get("targetAgentId"));
    if (question) {
      await addTaskQuestion({ taskId: id, question, targetRole, targetAgentId });
      revalidatePath(`/tasks/${id}`);
      revalidatePath("/questions");
      revalidatePath("/blocked");
    }
  }

  async function answerQuestionAction(formData: FormData) {
    "use server";
    await requireOperator();

    const questionId = String(formData.get("questionId") ?? "");
    const answer = String(formData.get("answer") ?? "").trim();
    const createDecision = String(formData.get("createDecision") ?? "") === "on";
    if (questionId && answer) {
      await answerTaskQuestion({
        id: questionId,taskId:id,
        answer,
        resolve: true,
        createDecision,
        decidedBy: "human",
        source: `question:${questionId}`
      });
      revalidatePath(`/tasks/${id}`);
      revalidatePath("/questions");
      revalidatePath("/blocked");
    }
  }

  async function addDecisionAction(formData: FormData) {
    "use server";
    await requireOperator();

    const decision = String(formData.get("decision") ?? "").trim();
    if (decision) {
      await addTaskDecision({
        taskId: id,
        decision,
        decidedBy: optionalString(formData.get("decidedBy")) ?? "human",
        source: optionalString(formData.get("source"))
      });
      revalidatePath(`/tasks/${id}`);
    }
  }

  async function addQaReportAction(formData: FormData) {
    "use server";
    await requireOperator();

    const recommendation = String(formData.get("recommendation") ?? "needs_human_review") as
      | "pass"
      | "fail"
      | "needs_human_review";
    const summary = String(formData.get("summary") ?? "").trim();
    if (!summary) {
      return;
    }

    await submitQaReport({
      taskId: id,
      agentId: optionalString(formData.get("agentId")),
      summary,
      checkedItems: lines(formData.get("checkedItems")),
      commandsRun: lines(formData.get("commandsRun")),
      issuesFound: lines(formData.get("issuesFound")),
      recommendation,
      actorType: "human"
    });

    revalidatePath(`/tasks/${id}`);
    revalidatePath("/board");
    revalidatePath("/reports");
  }

  async function addAcceptanceReportAction(formData: FormData) {
    "use server";
    await requireOperator();

    const decision = String(formData.get("decision") ?? "needs_more_qa") as
      | "accepted"
      | "rejected"
      | "needs_more_qa";
    const summary = String(formData.get("summary") ?? "").trim();
    if (!summary) {
      return;
    }

    await submitAcceptanceReport({
      taskId: id,
      agentId: optionalString(formData.get("agentId")),
      summary,
      decision,
      reason: optionalString(formData.get("reason")),
      actorType: "human"
    });

    revalidatePath(`/tasks/${id}`);
    revalidatePath("/board");
    revalidatePath("/reports");
  }

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="inline-list">
            <StatusPill status={task.status} />
            <span className="pill">P{task.priority}</span>
            {owner ? <span className="pill">{owner.name}</span> : null}
            {task.currentOwnerRole ? <span className="pill">{label(task.currentOwnerRole)}</span> : null}
          </div>
          <h1>{task.title}</h1>
          <p>{task.context.goal}</p>
        </div>
        <div className="actions">
          {link?.roomId && <Link className="button primary" href={"/?room="+link.roomId}>回到討論串</Link>}
          <Link className="button" href="/board">
            任務看板
          </Link>
          {managed?<span className="pill">聊天室派工 · 僅供檢視</span>:<Link className="button" href={`/tasks/${task.id}/edit`}>
            <Pencil size={16} />
            編輯任務
          </Link>}
        </div>
      </section>

      <section className="task-overview-grid">
        <div className="metric">
          <span>待回覆問題</span>
          <strong>{openQuestions.length}</strong>
        </div>
        <div className="metric">
          <span>驗收條件</span>
          <strong>
            {task.acceptanceCriteria.filter((criterion) => criterion.checked).length}/{task.acceptanceCriteria.length}
          </strong>
        </div>
        <div className="metric">
          <span>進度報告</span>
          <strong>{task.progressReports.length}</strong>
        </div>
        <div className="metric">
          <span>最新執行狀態</span>
          <strong className="metric-small">{label(latestProgress?.workerStatus ?? latestLease?.status ?? "none")}</strong>
        </div>
      </section>

      <section className="task-detail-layout">
        <div className="stack">
          <section className="section-tabs" aria-label="任務詳情分區">
            <a href="#context">任務說明</a>
            <a href="#questions">問題</a>
            <a href="#progress">進度</a>
            <a href="#reports">報告</a>
            <a href="#timeline">活動紀錄</a>
          </section>

          <section className="panel" id="context">
            <h2>任務說明</h2>
            <div className="stack">
              {task.context.background ? <p>{task.context.background}</p> : <p className="muted">未提供背景說明。</p>}
              <div className="context-grid">
                <div>
                  <h3>需求</h3>
                  {task.context.requirements.length === 0 ? <p className="muted">尚無需求。</p> : null}
                  <ul className="clean-list">
                    {task.context.requirements.map((requirement) => (
                      <li key={requirement}>{requirement}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3>限制條件</h3>
                  {task.context.constraints.length === 0 ? <p className="muted">尚無限制條件。</p> : null}
                  <ul className="clean-list">
                    {task.context.constraints.map((constraint) => (
                      <li key={constraint}>{constraint}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3>交接備註</h3>
                  {task.context.handoffNotes.length === 0 ? <p className="muted">尚無交接備註。</p> : null}
                  <ul className="clean-list">
                    {task.context.handoffNotes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </section>

          <section className="panel">
            <h2>驗收條件</h2>
            <div className="stack">
              {task.acceptanceCriteria.map((criterion) => (
                <form className="check-row" action={toggleCriterionAction} key={criterion.id}><fieldset disabled={managed} style={{display:"contents"}}>
                  <input name="criterionId" type="hidden" value={criterion.id} />
                  <input name="checked" type="hidden" value={String(!criterion.checked)} />
                  <button className={criterion.checked ? "button" : "button primary"} type="submit">
                    <CheckCircle2 size={16} />
                    {criterion.checked ? "取消勾選" : "標記已確認"}
                  </button>
                  <span>
                    <strong>{criterion.checked ? "已確認" : "待確認"}</strong> {criterion.description}
                  </span>
                </fieldset></form>
              ))}
              <form className="form compact-form" action={addCriterionAction}><fieldset disabled={managed} style={{display:"contents"}}>
                <div className="field">
                  <label htmlFor="description">新增驗收條件</label>
                  <input id="description" name="description" placeholder="新增驗收條件" />
                </div>
                <button className="button" type="submit">
                  新增驗收條件
                </button>
              </fieldset></form>
            </div>
          </section>

          <section className="panel" id="questions">
            <h2>問題</h2>
            <div className="stack">
              {openQuestions.length === 0 ? <p className="muted">目前沒有待回覆的問題。</p> : null}
              {openQuestions.map((question) => (
                <article className="question-card" key={question.id}>
                  <div className="inline-list">
                    <span className="pill status-blocked">待回覆</span>
                    {question.askedByAgentId ? <span className="pill">提問者 {question.askedByAgentId}</span> : null}
                    {question.targetRole ? <span className="pill">詢問 {label(question.targetRole)}</span> : null}
                    {question.targetAgentId ? <span className="pill">詢問 {question.targetAgentId}</span> : null}
                  </div>
                  <h2>{question.question}</h2>
                  <form className="form" action={answerQuestionAction}><fieldset disabled={managed} style={{display:"contents"}}>
                    <input name="questionId" type="hidden" value={question.id} />
                    <div className="field">
                      <label htmlFor={`answer-${question.id}`}>回覆內容</label>
                      <textarea id={`answer-${question.id}`} name="answer" placeholder="回答此問題" />
                    </div>
                    <div className="checkbox-grid">
                      <label>
                        <input name="createDecision" type="checkbox" />
                        同時記錄為決策
                      </label>
                    </div>
                    <button className="button primary" type="submit">
                      儲存回覆
                    </button>
                  </fieldset></form>
                </article>
              ))}
              {resolvedQuestions.length > 0 ? (
                <details className="details-panel">
                  <summary>已處理的問題（{resolvedQuestions.length}）</summary>
                  <div className="stack">
                    {resolvedQuestions.map((question) => (
                      <div className="answer-box" key={question.id}>
                        <strong>{question.question}</strong>
                        {question.answer ? <p>{question.answer}</p> : null}
                      </div>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
          </section>

          <section className="panel" id="progress">
            <h2>進度</h2>
            <div className="stack">
              {task.progressReports.length === 0 ? <p className="muted">尚無進度報告。</p> : null}
              {task.progressReports.map((report) => (
                <article className="report-card" key={report.id}>
                  <div className="inline-list">
                    <span className={report.needsResponse ? "pill status-blocked" : "pill"}>{label(report.workerStatus)}</span>
                    {report.needsResponse ? (
                      <span className="pill status-blocked">等待{label(report.expectedResponderRole ?? "")}回覆</span>
                    ) : null}
                    {report.handoffReady ? <span className="pill status-done">可交接</span> : null}
                  </div>
                  <strong>{report.summary}</strong>
                  {report.nextAction ? <p className="muted">下一步 {report.nextAction}</p> : null}
                  {report.continuationPrompt ? <pre>{report.continuationPrompt}</pre> : null}
                </article>
              ))}
            </div>
          </section>

          <section className="panel" id="reports">
            <h2>報告</h2>
            <DispatchNote task={task}/>
            <div className="context-grid">
              <div className="stack">
                <h3>驗測報告</h3>
                {task.qaReports.length === 0 ? <p className="muted">尚無驗測報告。</p> : null}
                {task.qaReports.map((report) => (
                  <article className="report-card" key={report.id}>
                    <span className="pill">{label(report.recommendation)}</span>
                    <ReportText summary={report.summary}/>
                    {report.checkedItems.length > 0 ? <p className="muted">已檢查項目 {report.checkedItems.join(", ")}</p> : null}
                    {report.issuesFound.length > 0 ? <p className="muted">發現的問題 {report.issuesFound.join(", ")}</p> : null}
                  </article>
                ))}
              </div>
              <div className="stack">
                <h3>驗收報告</h3>
                {task.acceptanceReports.length === 0 ? <p className="muted">尚無驗收報告。</p> : null}
                {task.acceptanceReports.map((report) => (
                  <article className="report-card" key={report.id}>
                    <span className="pill">{label(report.decision)}</span>
                    <ReportText summary={report.summary}/>
                    {report.reason ? <p className="muted">{report.reason}</p> : null}
                  </article>
                ))}
              </div>
            </div>
          </section>

          <section className="panel">
            <h2>決策紀錄</h2>
            <div className="stack">
              {task.decisions.length === 0 ? <p className="muted">尚無決策。</p> : null}
              {task.decisions.map((decision) => (
                <article className="report-card" key={decision.id}>
                  <strong>{decision.decision}</strong>
                  <p className="muted">
                    {label(decision.decidedBy)}
                    {decision.source ? ` · ${decision.source}` : ""}
                  </p>
                </article>
              ))}
            </div>
          </section>

          <section className="panel">
            <h2>交付項目與任務租約</h2>
            <div className="context-grid">
              <div className="stack">
                <h3>交付項目</h3>
                {task.artifacts.length === 0 ? <p className="muted">尚無交付項目。</p> : null}
                {task.artifacts.map((artifact) => (
                  <article className="report-card" key={artifact.id}>
                    <strong>{label(artifact.type)} · {artifact.title}</strong>
                    <details><summary>查看原始紀錄</summary><pre>{JSON.stringify(artifact.content, null, 2)}</pre></details>
                    {artifact.url ? <a href={artifact.url}>{artifact.url}</a> : null}
                  </article>
                ))}
              </div>
              <div className="stack">
                <h3>任務租約</h3>
                {task.leases.length === 0 ? <p className="muted">目前沒有有效租約。</p> : null}
                {task.leases.map((lease) => (
                  <article className="report-card" key={lease.id}>
                    <strong>{label(lease.status)}</strong>
                    <p className="muted">負責成員 {lease.agentId}</p>
                  </article>
                ))}
              </div>
            </div>
          </section>

          <section className="panel" id="timeline">
            <h2>活動紀錄</h2>
            <div className="timeline">
              {activity.map((item) => (
                <div className="timeline-item" key={item.id}>
                  <strong>{item.title}</strong>
                  {item.body && (item.type==="qa" || item.type==="acceptance"
                  ? <ReportText summary={item.body}/> : <p className="muted">{item.body}</p>)}
                  <time dateTime={item.at}>{formatDateTime(item.at)}</time>
                </div>
              ))}
            </div>
          </section>
        </div>

        <aside className="task-action-rail">
          <section className="panel">
            <h2>
              <GitBranch size={16} /> 變更階段
            </h2>
            {nextStatuses.length === 0 ? (
              <p className="muted">目前無法變更階段。</p>
            ) : (
              <form className="form" action={transitionAction}><fieldset disabled={managed} style={{display:"contents"}}>
                <div className="field">
                  <label htmlFor="toStatus">移至</label>
                  <select id="toStatus" name="toStatus">
                    {nextStatuses.map((status) => (
                      <option key={status} value={status}>
                        {taskStatusLabels[status]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="reason">原因</label>
                  <textarea id="reason" name="reason" placeholder="說明推進或退回原因" />
                </div>
                <div className="field">
                  <label htmlFor="requestedChanges">要求修改的內容</label>
                  <textarea id="requestedChanges" name="requestedChanges" placeholder="每行一項要求修改內容" />
                </div>
                <button className="button primary" type="submit">
                  更新狀態
                </button>
              </fieldset></form>
            )}
          </section>

          <section className="panel">
            <h2>
              <MessageSquarePlus size={16} /> 提出問題
            </h2>
            <form className="form" action={addQuestionAction}><fieldset disabled={managed} style={{display:"contents"}}>
              <div className="field">
                <label htmlFor="question">問題內容</label>
                <textarea id="question" name="question" placeholder="新增需要釐清的問題" />
              </div>
              <div className="field">
                <label htmlFor="targetRole">指定角色</label>
                <select id="targetRole" name="targetRole" defaultValue="">
                  <option value="">不指定</option>
                  <option value="pm">專案經理</option>
                  <option value="engineer">工程師</option>
                  <option value="qa">測試人員</option>
                  <option value="reviewer">審查人員</option>
                  <option value="observer">觀察員</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="targetAgentId">指定成員 ID</label>
                <input id="targetAgentId" name="targetAgentId" placeholder="agent-engineer-01" />
              </div>
              <button className="button" type="submit">
                送出問題
              </button>
            </fieldset></form>
          </section>

          <section className="panel">
            <h2>
              <ShieldCheck size={16} /> 驗測報告
            </h2>
            <form className="form" action={addQaReportAction}><fieldset disabled={managed} style={{display:"contents"}}>
              <div className="field">
                <label htmlFor="qa-summary">驗測摘要</label>
                <textarea id="qa-summary" name="summary" placeholder="驗測摘要" />
              </div>
              <div className="field">
                <label htmlFor="qa-recommendation">驗測建議</label>
                <select id="qa-recommendation" name="recommendation" defaultValue="needs_human_review">
                  <option value="pass">通過</option>
                  <option value="fail">未通過</option>
                  <option value="needs_human_review">需人工複核</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="qa-agent">測試人員 ID</label>
                <input id="qa-agent" name="agentId" placeholder="agent-qa-01" defaultValue={task.currentOwnerRole === "qa" ? task.currentOwnerAgentId ?? "" : ""} />
              </div>
              <div className="field">
                <label htmlFor="checkedItems">已檢查項目</label>
                <textarea id="checkedItems" name="checkedItems" placeholder="每行一個檢查項目" />
              </div>
              <div className="field">
                <label htmlFor="commandsRun">已執行的指令</label>
                <textarea id="commandsRun" name="commandsRun" placeholder="npm test" />
              </div>
              <div className="field">
                <label htmlFor="issuesFound">發現的問題</label>
                <textarea id="issuesFound" name="issuesFound" placeholder="若未通過，請每行列出一個問題" />
              </div>
              <button className="button" type="submit">
                新增驗測報告
              </button>
            </fieldset></form>
          </section>

          <section className="panel">
            <h2>
              <ClipboardCheck size={16} /> 驗收
            </h2>
            <form className="form" action={addAcceptanceReportAction}><fieldset disabled={managed} style={{display:"contents"}}>
              <div className="field">
                <label htmlFor="acceptance-summary">驗收摘要</label>
                <textarea id="acceptance-summary" name="summary" placeholder="專案經理驗收摘要" />
              </div>
              <div className="field">
                <label htmlFor="acceptance-decision">驗收決定</label>
                <select id="acceptance-decision" name="decision" defaultValue="needs_more_qa">
                  <option value="accepted">驗收通過</option>
                  <option value="rejected">驗收未通過</option>
                  <option value="needs_more_qa">需補充測試</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="acceptance-agent">專案經理 ID</label>
                <input id="acceptance-agent" name="agentId" placeholder="agent-pm-01" />
              </div>
              <div className="field">
                <label htmlFor="acceptance-reason">原因</label>
                <textarea id="acceptance-reason" name="reason" placeholder="驗收未通過或需補充測試時，請填寫原因" />
              </div>
              <button className="button" type="submit">
                新增驗收報告
              </button>
            </fieldset></form>
          </section>

          <section className="panel">
            <h2>新增決策</h2>
            <form className="form" action={addDecisionAction}><fieldset disabled={managed} style={{display:"contents"}}>
              <div className="field">
                <label htmlFor="decision">決策內容</label>
                <textarea id="decision" name="decision" placeholder="記錄已確認且會影響後續工作的決策" />
              </div>
              <div className="field">
                <label htmlFor="decidedBy">決策者</label>
                <input id="decidedBy" name="decidedBy" placeholder="預設為使用者" />
              </div>
              <div className="field">
                <label htmlFor="source">來源</label>
                <input id="source" name="source" placeholder="例如：使用者確認" />
              </div>
              <button className="button" type="submit">
                儲存決策
              </button>
            </fieldset></form>
          </section>
        </aside>
      </section>
    </>
  );
}
