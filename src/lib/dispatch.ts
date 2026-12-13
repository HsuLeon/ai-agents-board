import type { TaskStatus } from "./types";
import { sourceLabel, type Member } from "./chat";

export const steps = [
  {role:"pm", label:"規劃", status:"planning"},
  {role:"engineer", label:"實作", status:"development"},
  {role:"reviewer", label:"審查", status:"development"},
  {role:"qa", label:"驗測", status:"qa"},
  {role:"pm", label:"彙整", status:"acceptance"}
] as const;
export type FlowRole = typeof steps[number]["role"];
export type Assignee = {id:string; name:string; source:string};
export type Roster = Record<FlowRole,Assignee>;
export const recipes = { win32:"Windows 視窗 · C++ / MSVC x64", typescript:"TypeScript · JSON 函式" };
export const toolNames = {read:"讀取工作區與原始碼",write:"寫入原始碼",build:"建置",test:"執行測試",pack:"打包 ZIP"};
export type Tool = keyof typeof toolNames;
export type Recipe = keyof typeof recipes;
export type Project = {recipe:Recipe; builder:"engineer"|"reviewer"};
export type Output = {dir:string; sourceHash:string; binaryHash:string};
export function boardCapabilities(mode?:string,tools:string[]=[]) {
  if(mode==="off") return ["board:off"];
  if(mode!=="custom") return [];
  return ["board:custom",...new Set(tools.filter(k=>Object.hasOwn(toolNames,k)).map(k=>"board:"+k))];
}
export function toolMode(caps:string[]) {
  return caps.includes("board:off") ? "off" : caps.includes("board:custom") ? "custom" : "role";
}
export function toolsFor(roles:string[], caps:string[]):Tool[] {
  const mode=toolMode(caps);
  if (mode==="off") return [];
  if (mode==="custom") return (Object.keys(toolNames) as Tool[]).filter(k=>caps.includes("board:"+k));
  const tools = new Set<Tool>(["read"]);
  if (roles.includes("engineer")) tools.add("write");
  if (roles.includes("reviewer") || roles.includes("engineer")) {
    tools.add("read"); tools.add("build"); tools.add("pack");
  }
  if (roles.includes("qa")) {tools.add("read");tools.add("test");}
  return [...tools];
}
export function requiredTools(project:Project,role:FlowRole):Tool[] {
  const need:Tool[]=role==="engineer"?["write"]:role==="reviewer"?["read"]:role==="qa"?["read","test"]:[];
  if(role===project.builder) need.push("build","pack");
  return need;
}
export function missingTools(m:Member,project:Project,role:FlowRole) {
  const allowed=toolsFor(m.roles,m.capabilities);
  return requiredTools(project,role).filter(k=>!allowed.includes(k)).map(k=>toolNames[k]);
}
export type ResumePhase = "running" | "verify" | "ready";
export type FlowResumePlan = { revision:number; next:string };

export type Flow = {
  resumePhase?:ResumePhase;
  meetingId?:string;
  repairs?:number;
  project?:Project;
  output?:Output;
  operation?:"build"|"test"|"pack";
  checks?:string;
  tests?:string;
  manualProof?:boolean;
  taskId: string;
  roomId: string;
  phase: "running" | "verify" | "failed" | "cancelled" | "ready" | "done";
  index: number;
  revision: number;
  changes: number;
  roster: Roster;
  history: number[];
  needProof: boolean;
  unverified?: boolean;
  note: string;
  started: number;
};

export function rosterFor(team: Member[]): Roster | undefined {
  const roster = {} as Roster;
  for (const {role} of steps) {
    const a = team.find(m => m.roles.includes(role));
    if (!a) return;
    roster[role] = {id:a.id, name:a.name, source:sourceLabel(a)};
  }
  return roster;
}

export function workingRole(f:Flow) {
  return f.operation==="build"||f.operation==="pack" ? f.project!.builder : steps[f.index].role;
}
export function stageLabel(f:Flow) {
  return f.operation ? {build:"建置",test:"測試",pack:"打包"}[f.operation] : steps[f.index].label;
}
export function flowLabel(f: Flow) {
  const member = f.roster[workingRole(f)];
  switch (f.phase) {
    case "running": return member.name + " · "+stageLabel(f)+"中";
    case "failed": return member.name + " · "+stageLabel(f)+"暫停";
    case "verify": return "等待本機驗證結果";
    case "cancelled": return "已中止";
    case "ready": return f.unverified ? "QA 尚未驗證" : "等待你驗收";
    case "done": return "已驗收";
  }
}
export function boardStatus(f: Flow): TaskStatus {
  if (f.phase === "cancelled" || f.phase === "failed") return "blocked";
  if (f.phase === "done") return "done";
  if (f.phase === "verify") return "development";
  if (f.operation === "pack") return "qa";
  if (f.phase === "ready" && f.unverified) return "qa";
  return steps[f.index].status;
}

export const archivePrefix = "已封存 · ";
