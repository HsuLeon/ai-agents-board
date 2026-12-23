import {boardFailure} from "@/lib/board-write";
import { NextResponse } from "next/server";
import {transitionSchema} from "@/lib/board-input";
import { transitionTask } from "@/lib/db";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const payload = transitionSchema.safeParse(await request.json().catch(()=>null));
    if (!payload.success) {
      return NextResponse.json({ error: payload.error.flatten() }, { status: 400 });
    }

    const task = await transitionTask({
      taskId: id,
      ...payload.data
    });

    return NextResponse.json({ task });
  } catch (error) {
    return boardFailure(error);
  }
}
