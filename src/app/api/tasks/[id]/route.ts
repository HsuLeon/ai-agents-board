import {workerVisible} from "@/lib/db";
import {authenticateAgent} from "@/lib/agent-auth";
import type {NextRequest} from "next/server";
import { NextResponse } from "next/server";
import { getTask } from "@/lib/db";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth=request.headers.has("authorization")?await authenticateAgent(request):null;
  if(auth?.error)return auth.error;
  const task = await getTask(id);
  if(auth?.agent && task && !workerVisible(auth.agent,task))return NextResponse.json({error:"Task unavailable"},{status:403});
  if (!task) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  return NextResponse.json({ task });
}
