import {qaResult} from "@/lib/board-input";
import {boardFailure} from "@/lib/board-write";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateAgent } from "@/lib/agent-auth";
import { submitQaReport } from "@/lib/db";

const qaReportSchema = z.object({
  summary: z.string().min(1),
  checkedItems: z.array(z.string()).default([]),
  commandsRun: z.array(z.string()).default([]),
  issuesFound: z.array(z.string()).default([]),
  recommendation: qaResult
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authenticateAgent(request);
    if (auth.error) {
      return auth.error;
    }

    const body = await request.json().catch(() => null);
    const payload = qaReportSchema.safeParse(body);
    if (!payload.success) {
      return NextResponse.json({ error: payload.error.flatten() }, { status: 400 });
    }

    const { id } = await params;
    const report = await submitQaReport({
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
