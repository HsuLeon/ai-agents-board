import { apiProject } from "@/lib/projects";
import { NextResponse } from "next/server";
import { scanWatchdog } from "@/lib/db";

export async function POST(request: Request) {
  const projectId = await apiProject(request);
  if (!projectId) return NextResponse.json({ error: "找不到啟用中的專案" }, { status: 404 });
  const results = await scanWatchdog(new Date(), projectId);
  return NextResponse.json({ scannedAt: new Date().toISOString(), results });
}
