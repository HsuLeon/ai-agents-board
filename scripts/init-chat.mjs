import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
try {
  const {id:projectId}=await db.project.findFirst({where:{archived:false}})??await db.project.create({data:{name:"我的專案"}});
  if (!(await db.chatRoom.count())) {
    await db.chatRoom.create({ data: { projectId,name: "專案大廳" } });
  }
  if (!(await db.agent.count())) {
    const models = await fetch("http://127.0.0.1:11434/api/tags", {
      signal: AbortSignal.timeout(3000)
    }).then(r => r.json()).catch(() => ({}));
    const names = (models.models ?? []).map(m => m.name).filter(n => !n.includes("cloud"));
    const local = names.find(n => n === "gemma4:e4b") ?? names[0];
    const profiles = [
      ["Mia", "pm", local ? "ollama" : "claude"],
      ["Kai", "engineer", "codex"],
      ["Alex", "reviewer", "claude"],
      ["Luna", "qa", local ? "ollama" : "claude"]
    ];
    await db.$transaction(profiles.map(([name, role, provider]) =>
      db.agent.create({ data: {
        projectId,name, provider, model: provider === "ollama" ? local : null,
        roles: { create: [{ role }] }
      } })
    ));
  }
} finally {
  await db.$disconnect();
}
