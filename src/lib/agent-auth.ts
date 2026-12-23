import { NextRequest, NextResponse } from "next/server";
import { getAgentByToken } from "./db";

export async function authenticateAgent(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  const bearerPrefix = "Bearer ";

  if (authorization?.startsWith(bearerPrefix)) {
    const token = authorization.slice(bearerPrefix.length).trim();
    const agent = token ? await getAgentByToken(token) : undefined;

    if (!agent) {
      return {
        error: NextResponse.json({ error: "Invalid agent token" }, { status: 401 })
      };
    }

    if (agent.status !== "active") {
      return {
        error: NextResponse.json({ error: "Agent is not active" }, { status: 403 })
      };
    }

    const selected=request.headers.get("x-board-member");
    if(selected && selected!==agent.id)
      return {error:NextResponse.json({error:"權杖與選定的成員不符。"},{status:403})};
    return { agent };
  }

  return {error:NextResponse.json({error:"Missing bearer token"},{status:401})};
}
