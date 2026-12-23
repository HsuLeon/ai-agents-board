import { apiAgentSchema } from "@/lib/board-input";
import { apiProject } from "@/lib/projects";
import { NextResponse } from "next/server";
import { createAgent, listAgents } from "@/lib/db";
import { provisionRabbitMqForAgent } from "@/lib/rabbitmq";

export async function GET(request: Request) {
  const projectId = await apiProject(request);
  if (!projectId) return NextResponse.json({ error: "找不到啟用中的專案" }, { status: 404 });
  return NextResponse.json({ agents: await listAgents(projectId) });
}

export async function POST(request: Request) {
  const payload = apiAgentSchema.safeParse(await request.json().catch(()=>null));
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
