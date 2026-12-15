import { apiProject } from "@/lib/projects";
import { NextResponse } from "next/server";
import { listAgentEvents } from "@/lib/db";

export async function GET(request: Request) {
  const projectId = await apiProject(request);
  if (!projectId) return NextResponse.json({ error: "找不到啟用中的專案" }, { status: 404 });
  return NextResponse.json({ events: await listAgentEvents({ projectId, limit: 100 }) });
}
