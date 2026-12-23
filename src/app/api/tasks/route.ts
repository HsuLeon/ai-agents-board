import {boardFailure} from "@/lib/board-write";
import { taskSchema } from "@/lib/board-input";
import { apiProject } from "@/lib/projects";
import { NextResponse } from "next/server";
import { createTask, listTasks } from "@/lib/db";

export async function GET(request: Request) {
  const projectId = await apiProject(request);
  if (!projectId) return NextResponse.json({ error: "找不到啟用中的專案" }, { status: 404 });
  return NextResponse.json({ tasks: await listTasks(projectId) });
}

export async function POST(request: Request) {
  const payload = taskSchema.safeParse(await request.json().catch(()=>null));
  if (!payload.success) {
    return NextResponse.json({ error: payload.error.flatten() }, { status: 400 });
  }

  try {
    const task = await createTask(payload.data);
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) { return boardFailure(error); }
}
