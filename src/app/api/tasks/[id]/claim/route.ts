import {boardFailure} from "@/lib/board-write";
import { NextRequest, NextResponse } from "next/server";
import { authenticateAgent } from "@/lib/agent-auth";
import { claimTask } from "@/lib/db";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authenticateAgent(request);
    if (auth.error) {
      return auth.error;
    }

    const { id } = await params;
    const result = await claimTask({ taskId: id, agentId: auth.agent.id });
    return NextResponse.json(result);
  } catch (error) {
    return boardFailure(error);
  }
}
