import { taskStatusLabels } from "./workflow";
import type { AgentRole } from "./types";

export const roleLabels: Record<AgentRole, string> = {
  pm: "專案經理", engineer: "工程師", qa: "測試人員", reviewer: "審查人員", observer: "觀察員"
};

// Display only. Keep machine values for forms, filters, event payloads and API requests.
const labels: Record<string, string> = {
  ...roleLabels,
  codex: "Codex", claude: "Claude", ollama: "Ollama", openclaw: "OpenClaw", manual: "手動", other: "其他",
  active: "已啟用", paused: "已暫停", disabled: "已停用",
  human: "使用者", agent: "AI 成員", system: "系統", none: "無", unassigned: "未指派",
  open: "待回覆", answered: "已回覆", resolved: "已解決", cancelled: "已取消", all: "全部",
  question: "問題", progress: "回報進度", pass: "通過", fail: "未通過", needs_human_review: "需人工複核",
  accepted: "驗收通過", rejected: "驗收未通過", needs_more_qa: "需補充測試",
  assigned: "已指派", acknowledged: "已確認收到", queued: "已排隊", claimed: "已認領",
  in_progress: "執行中", progress_reported: "已回報進度", waiting_for_pm: "等待專案經理回覆",
  waiting_for_engineer: "等待工程師回覆", waiting_for_human: "等待使用者回覆", waiting_for_qa: "等待測試人員回覆",
  blocked: "受阻", released: "已釋出", completed: "已完成", failed: "失敗", expired: "已逾期",
  answer_question: "回覆問題", resume_current_task: "繼續目前任務", claim_available_task: "認領可承接的任務", wait: "等待",
  acknowledge: "確認收到", claim: "認領任務", heartbeat: "回報狀態", release: "釋出任務",
  pending: "等待發送", published: "已發送", skipped: "已略過", provisioned: "已建立", deprovisioned: "已移除",
  question_created: "新增問題", question_answered: "已回覆問題", task_transitioned: "任務階段已變更",
  task_assigned: "已指派任務", task_queued: "任務已排隊", log: "紀錄", file: "檔案", plan: "計畫",
  link: "連結", document: "文件", code: "程式碼", report: "報告", "user-confirmation": "使用者確認"
};

export function label(value: string) {
  return Object.hasOwn(labels, value) ? labels[value] : value;
}

export function stage(value: string) {
  return Object.hasOwn(taskStatusLabels, value) ? taskStatusLabels[value as keyof typeof taskStatusLabels] : value;
}

const messages: Record<string, string> = {
  "Task created": "已建立任務",
  "Task claimed.": "已認領任務。",
  "Task released.": "已釋出任務。",
  "Task not found": "找不到任務。",
  "Agent not found": "找不到成員。",
  "QA report recommendation: pass": "驗測結果通過。",
  "PM acceptance accepted": "專案經理已驗收。",
  "A question is targeted to this agent or role.": "有問題指派給此成員或角色。",
  "A question asked by this agent was answered.": "此成員提出的問題已獲回覆。",
  "No current work or matching available task.": "目前沒有執行中或符合條件的任務。",
  "A question is targeted to this agent or one of its roles.": "有問題指派給此成員或其負責的角色。",
  "This agent has a current resumable task.": "此成員有可繼續執行的任務。",
  "The agent has capacity and matching available work.": "此成員可接手符合條件的任務。",
  "Matching work exists, but the agent has no free capacity.": "有符合條件的任務，但此成員已達任務上限。",
  "No target agent or role routing key.": "未指定成員或角色的路由鍵。",
  "Invalid agent token": "成員權杖無效。",
  "Agent is not active": "成員尚未啟用。",
  "Unknown agent": "找不到此成員。",
  "Missing Authorization bearer token or X-Agent-Id header": "缺少 Bearer 權杖或 X-Agent-Id 標頭。",
  "RabbitMQ management API is not configured.": "尚未設定 RabbitMQ 管理 API。"
};

export function systemText(text?: string) {
  if (!text) return "";
  if (Object.hasOwn(messages, text)) return messages[text];
  if (/^RabbitMQ (provision|deprovision|publish) skipped because RABBITMQ_MANAGEMENT_URL/.test(text)) {
    return "已略過此操作。請確認已設定 RABBITMQ_MANAGEMENT_URL、RABBITMQ_USERNAME 和 RABBITMQ_PASSWORD。";
  }
  return text
    .replace(/^RabbitMQ queue (.+) is provisioned\.$/, "已建立 RabbitMQ 佇列 $1。")
    .replace(/^RabbitMQ queue (.+) is deleted\.$/, "已刪除 RabbitMQ 佇列 $1。")
    .replace(/^RabbitMQ request failed \((\d+)\): /, "RabbitMQ 請求失敗（$1） ")
    .replace(/^Wake signal published to (.+)\.$/, "已向 $1 發送喚醒通知。")
    .replace(/^Task moved from (\w+) to (\w+)\.$/, (_, from, to) => stage(from)+" → "+stage(to))
    .replace(/^Task dispatched to (.+)\.$/, "任務已指派給 $1。")
    .replace(/^Task queued for (.+); agent is at capacity\.$/, "$1 已達任務上限，任務已排隊。")
    .replace(/^Dispatched to (.+) for role (\w+)\.$/, (_, name, role) => "已指派給 "+name+"（"+label(role)+"）。")
    .replace(/^Queued for (.+); agent is at capacity\.$/, "$1 已達任務上限，任務已排隊。")
    .replace(/^Dispatch skipped: no active agent has role (\w+)\.$/, (_, role) => "已略過派工，沒有已啟用的"+label(role)+"。")
    .replace(/^Watchdog marked task stalled because (\d+) active lease\(s\) expired\.$/, "有 $1 筆任務租約逾期，系統已將任務標記為停滯。")
    .replace(/^(.+) is at max concurrency\. Task queued instead of claimed\.$/, "$1 已達任務上限，任務已排隊。")
    .replace(/^Agent has (\d+) active task lease\(s\)\. Release or reassign work before deleting\.$/, "刪除前請先釋出或重新指派 $1 筆有效的任務租約。")
    .replace(/^Heartbeat: /, "定期回報 · ")
    .replace(/^Released: /, "已釋出 · ");
}
