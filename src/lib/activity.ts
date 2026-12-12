import { label, systemText } from "@/lib/ui-text";
import { taskStatusLabels } from "./workflow";
import type { Task } from "./types";

export type ActivityItem = {
  id: string;
  at: string;
  type: "transition" | "question" | "decision" | "qa" | "acceptance" | "artifact";
  title: string;
  body?: string;
};

export function taskActivity(task: Task): ActivityItem[] {
  const items: ActivityItem[] = [];

  for (const transition of task.transitions) {
    items.push({
      id: `transition-${transition.id}`,
      at: transition.createdAt,
      type: "transition",
      title: transition.fromStatus
        ? `${taskStatusLabels[transition.fromStatus]} → ${taskStatusLabels[transition.toStatus]}`
        : `已建立任務 · ${taskStatusLabels[transition.toStatus]}`,
      body: systemText(transition.reason)
    });
  }

  for (const question of task.questions) {
    items.push({
      id: `question-${question.id}`,
      at: question.createdAt,
      type: "question",
      title: question.status === "answered" ? "已回覆問題" : question.status === "cancelled" ? "已取消問題" : "提出問題",
      body: question.answer ? `${question.question} / ${question.answer}` : question.question
    });
  }

  for (const decision of task.decisions) {
    items.push({
      id: `decision-${decision.id}`,
      at: decision.createdAt,
      type: "decision",
      title: `決策者 · ${label(decision.decidedBy)}`,
      body: decision.decision
    });
  }

  for (const comment of task.comments) {
    items.push({
      id: `comment-${comment.id}`,
      at: comment.createdAt,
      type: comment.authorType === "system" ? "transition" : "artifact",
      title: `${label(comment.authorType)}留言`,
      body: systemText(comment.body)
    });
  }

  for (const report of task.qaReports) {
    items.push({
      id: `qa-${report.id}`,
      at: report.createdAt,
      type: "qa",
      title: `驗測報告 · ${label(report.recommendation)}`,
      body: report.summary
    });
  }

  for (const report of task.progressReports) {
    items.push({
      id: `progress-${report.id}`,
      at: report.createdAt,
      type: "artifact",
      title: `進度回報 · ${label(report.workerStatus)}`,
      body: report.nextAction ? `${report.summary} · 下一步 ${report.nextAction}` : report.summary
    });
  }

  for (const report of task.acceptanceReports) {
    items.push({
      id: `acceptance-${report.id}`,
      at: report.createdAt,
      type: "acceptance",
      title: `驗收報告 · ${label(report.decision)}`,
      body: report.reason ? `${report.summary} / ${report.reason}` : report.summary
    });
  }

  for (const artifact of task.artifacts) {
    items.push({
      id: `artifact-${artifact.id}`,
      at: artifact.createdAt,
      type: "artifact",
      title: `交付項目 · ${artifact.title}`
    });
  }

  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("zh-TW", {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(value));
}
