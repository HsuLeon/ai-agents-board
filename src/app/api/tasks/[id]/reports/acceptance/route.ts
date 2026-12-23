import {acceptanceResult} from "@/lib/board-input";
import {boardFailure} from "@/lib/board-write";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateAgent } from "@/lib/agent-auth";
import { submitAcceptanceReport } from "@/lib/db";

const acceptanceReportSchema = z.object({
  summary: z.string().min(1),
  decision: acceptanceResult,
  reason: z.string().optional()
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authenticateAgent(request);
    if (auth.error) {
      return auth.error;
    }

    const body = await request.json().catch(() => null);
    const payload = acceptanceReportSchema.safeParse(body);
    if (!payload.success) {
      return NextResponse.json({ error: payload.error.flatten() }, { status: 400 });
    }

    const { id } = await params;
    const report = await submitAcceptanceReport({
      taskId: id,
      agentId: auth.agent.id,
      actorType: "agent",
      ...payload.data
    });
    return NextResponse.json({ report }, { status: 201 });
  } catch (error) {
    return boardFailure(error);
  }
}
