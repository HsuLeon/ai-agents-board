import type { Agent, AgentRole } from "./types";

export const sources = { codex: "ChatGPT", claude: "Claude", ollama: "Ollama" };
export type Source = keyof typeof sources;
export const roles: Record<AgentRole, string> = {
  pm: "PM", engineer: "Engineer", qa: "QA", reviewer: "Reviewer", observer: "Observer"
};
export type Member = Pick<Agent, "id" | "name" | "model" | "ollamaContext" | "ollamaHost" | "roles" | "notes" | "status" | "capabilities"> & { provider: Source };
export type Catalog = { defaultModel?:string; options:{value:string; label:string}[] };
export type OllamaConnection={ollamaHost:string;ollamaReachable:boolean;models:string[]};
export type Health = { hosts?:OllamaConnection[]; codex: boolean; claude: boolean; models: string[]; ollamaHost?: string; ollamaReachable?: boolean };
export type ReplyEvent = {
  inquiryIds?:string[];
  at?:number;
  label:string;
  detail?:string;
  model?:string;
};
export type Message = {
  replyLog?:ReplyEvent[];
  id: number; agentId: string | null; author: string; source: string | null;
  role: AgentRole | null; body: string; createdAt: string; targets: string; replyTo: number | null;
};
export type RoomSummary = {
  id: string;
  name: string;
  updatedAt: string;
  _count: {messages: number; tasks: number};
};
export type ProjectSummary={id:string;name:string;archived:boolean;revision:number};
export type Discussion = {
  usage?:import("./model-activity").ModelLog[];
  running?:ReturnType<typeof import("./model-activity").running>;
  projects?:ProjectSummary[];
  project?:ProjectSummary & {roots:string[];investigate:boolean};
  coordination?:import("./coordination").Coordination|null;
  coordinationHistory?:import("./coordination").Coordination[];
  sharing?:import("./agent-memory").Policy;
  meeting?: import("./meeting").Meeting | null;
  workspace?: import("./space-store").SpaceInfo;
  flow?: import("./dispatch").Flow | null;
  download?: string;
  rooms: RoomSummary[];
  archives: RoomSummary[];
  members: Member[];
  messages: Message[];
  roomId: string;
  tasks: {id: string; title: string; currentOwnerAgentId: string | null; status: string}[];
};

export function available(agent: Member, health: Health) {
  return agent.status === "active" && (agent.provider === "ollama"
    ? !!(health.hosts?.find(h=>h.ollamaHost===agent.ollamaHost)?.models ?? (health.hosts?[]:health.models)).includes(agent.model ?? "") : health[agent.provider]);
}
export function replyLabel(agent:Member,reported?:string) {
  if(agent.provider==="ollama")return sourceLabel({...agent,model:reported||agent.model});
  return reported ? [sources[agent.provider],reported].join(" · ") :
    sourceLabel(agent)+(agent.model ? "（指定）" : " · CLI 自動");
}
export function sourceLabel(agent: Member) {
  const label=[sources[agent.provider], agent.model].filter(Boolean).join(" · ");
  return agent.provider==="ollama"&&agent.ollamaHost ? label+" @ "+agent.ollamaHost : label;
}
