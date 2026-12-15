import { apiProject } from "@/lib/projects";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAgent, listAgents } from "@/lib/db";
import { provisionRabbitMqForAgent } from "@/lib/rabbitmq";

const agentSchema = z.object({
  projectId:z.string().optional(),
  name: z.string().min(1),
  model: z.string().trim().max(120).optional(),
  provider: z.enum(["codex", "claude", "ollama", "openclaw", "manual", "other"]),
  status: z.enum(["active", "paused", "disabled"]).default("active"),
  roles: z.array(z.enum(["pm", "engineer", "qa", "reviewer", "observer"])).min(1),
  capabilities: z.array(z.string().refine(c=>!c.toLowerCase().startsWith("board:ollama-host:"))).default([]),
  maxConcurrentTasks: z.number().int().min(1).default(1),
  notes: z.string().optional()
});

export async function GET(request: Request) {
  const projectId = await apiProject(request);
  if (!projectId) return NextResponse.json({ error: "找不到啟用中的專案" }, { status: 404 });
  return NextResponse.json({ agents: await listAgents(projectId) });
}

export async function POST(request: Request) {
  const payload = agentSchema.safeParse(await request.json());
  if (!payload.success) {
    return NextResponse.json({ error: payload.error.flatten() }, { status: 400 });
  }

  const agent = await createAgent(payload.data);
  try {
    const rabbitmq = await provisionRabbitMqForAgent(agent);
    return NextResponse.json({ agent, rabbitmq }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        agent,
        rabbitmq: {
          status: "error",
          message: error instanceof Error ? error.message : "RabbitMQ provisioning failed"
        }
      },
      { status: 201 }
    );
  }
}
