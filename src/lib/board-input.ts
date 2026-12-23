import { z } from "zod";
export const agentSchema = z.object({
  projectId:z.string().min(1).max(100).optional(),
  name: z.string().trim().min(1).max(80),
  model: z.string().trim().max(120).optional(),
  provider: z.enum(["codex", "claude", "ollama", "openclaw", "manual", "other"]),
  status: z.enum(["active", "paused", "disabled"]).default("active"),
  roles: z.array(z.enum(["pm", "engineer", "qa", "reviewer", "observer"])).min(1),
  capabilities: z.array(z.string().trim().min(1).max(500)).default([]),
  maxConcurrentTasks: z.number().int().min(1).max(100).default(1),
  notes: z.string().max(16000).optional()
});

export const apiAgentSchema=agentSchema.refine(x=>!x.capabilities.some(c=>c.toLowerCase().startsWith("board:")));
export const taskSchema = z.object({
  projectId:z.string().min(1).max(100).optional(),
  title: z.string().trim().min(1).max(240),
  status: z.enum(["planning", "discussion", "development", "qa", "acceptance", "done", "blocked", "stalled"]).default("planning"),
  priority: z.number().int().min(0).max(100).default(50),
  currentOwnerAgentId: z.string().min(1).max(100).optional(),
  currentOwnerRole: z.enum(["pm", "engineer", "qa", "reviewer", "observer"]).optional(),
  goal: z.string().trim().min(1).max(16000),
  background: z.string().max(16000).default(""),
  requirements: z.array(z.string().max(16000)).max(500).default([]),
  constraints: z.array(z.string().max(16000)).max(500).default([]),
  handoffNotes: z.array(z.string().max(16000)).max(500).default([]),
  acceptanceCriteria: z.array(z.string().max(16000)).max(500).default([])
});


export const roles=z.enum(["pm","engineer","qa","reviewer","observer"]);
export const fieldText=z.string().trim().min(1).max(16000);
export const transitionSchema=z.object({
  toStatus:taskSchema.shape.status.removeDefault(),
  revision:z.number().int().nonnegative(),
  reason:z.string().max(16000).optional(),
  requestedChanges:z.array(fieldText).max(200).optional()
});
export const qaResult=z.enum(["pass","fail","needs_human_review"]);
export const acceptanceResult=z.enum(["accepted","rejected","needs_more_qa"]);
