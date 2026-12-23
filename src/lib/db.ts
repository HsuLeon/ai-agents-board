import { agentSchema,taskSchema,fieldText,roles,qaResult,acceptanceResult,transitionSchema } from "./board-input";
import {activeProject} from "./projects";
import {memberHost,hostPrefix,contextPrefix,storedContext} from "./ollama-host";
import { prisma, prisma as client } from "./prisma";
import { createHash, randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { BoardError, boardWrite, lockProject, lockTask, managed, managedTask, writeState, type Tx } from "./board-write";
import { activeTaskStatuses, canTransition } from "./workflow";
import {
  activeWorkerStatuses,
  capacityWorkerStatuses,
  latestLeaseForAgent,
  sortTasksForWorker,
  taskHasAgentLease
} from "./worker-status";
import type {
  AcceptanceReport,
  Agent,
  AgentEvent,
  AgentProvider,
  AgentRole,
  AgentStatus,
  AgentWorkStatus,
  QaReport,
  Task,
  TaskArtifact,
  TaskQuestion,
  TaskStatus
} from "./types";

const taskInclude = {
  context: true,
  acceptanceCriteria: true,
  questions: true,
  decisions: true,
  comments: true,
  leases: true,
  artifacts: true,
  progressReports: true,
  qaReports: true,
  acceptanceReports: true,
  transitions: true
};

const agentInclude = {
  roles: true,
  capabilities: true
};

function toAgentEvent(event: {
  id: string;
  type: string;
  targetAgentId: string | null;
  targetRole: string | null;
  taskId: string | null;
  questionId: string | null;
  reason: string | null;
  payload: string;
  publishStatus: string;
  publishMessage: string | null;
  publishedAt: Date | null;
  acknowledgedAt: Date | null;
  createdAt: Date;
}): AgentEvent {
  return {
    id: event.id,
    type: event.type,
    targetAgentId: event.targetAgentId ?? undefined,
    targetRole: (event.targetRole as AgentRole | null) ?? undefined,
    taskId: event.taskId ?? undefined,
    questionId: event.questionId ?? undefined,
    reason: event.reason ?? undefined,
    payload: parseUnknown(event.payload),
    publishStatus: event.publishStatus as AgentEvent["publishStatus"],
    publishMessage: event.publishMessage ?? undefined,
    publishedAt: event.publishedAt?.toISOString(),
    acknowledgedAt: event.acknowledgedAt?.toISOString(),
    createdAt: event.createdAt.toISOString()
  };
}

function parseArray(value?: string | null): string[] {
  if (!value) {
    return [];
  }

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseUnknown(value?: string | null): unknown {
  if (!value) {
    return {};
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

const agentIncludeArgs = { include: agentInclude };
type PrismaAgent = Prisma.AgentGetPayload<typeof agentIncludeArgs>;

function toAgent(agent: NonNullable<PrismaAgent>): Agent {
  return {
    id: agent.id,projectId:agent.projectId,projectMemberId:agent.projectMemberId,
    name: agent.name,
    provider: agent.provider as AgentProvider,
    model: agent.model ?? undefined,
    ollamaContext: storedContext(agent.capabilities.map(c=>c.capability)),
    ollamaHost: agent.provider==="ollama"||agent.capabilities.some(c=>c.capability.startsWith(hostPrefix)) ? memberHost(agent.capabilities.map(c=>c.capability)) : undefined,
    status: agent.status as AgentStatus,
    roles: agent.roles.map((role) => role.role as AgentRole),
    capabilities: agent.capabilities.map((capability) => capability.capability).filter(c=>!c.startsWith(hostPrefix)&&!c.startsWith(contextPrefix)),
    maxConcurrentTasks: agent.maxConcurrentTasks,
    notes: agent.notes ?? undefined,
    hasApiToken: Boolean(agent.apiTokenHash),
    tokenLastUsedAt: agent.tokenLastUsedAt?.toISOString()
  };
}

export function hashAgentToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function generateAgentToken() {
  return `aab_${randomBytes(32).toString("base64url")}`;
}

const taskIncludeArgs = { include: taskInclude };
type PrismaTask = Prisma.TaskGetPayload<typeof taskIncludeArgs>;

function toTaskQuestion(question: PrismaTask["questions"][number]): TaskQuestion {
  return {
    id: question.id,
    question: question.question,
    status: question.status as TaskQuestion["status"],
    answer: question.answer ?? undefined,
    askedByAgentId: question.askedByAgentId ?? undefined,
    targetRole: (question.targetRole as AgentRole | null) ?? undefined,
    targetAgentId: question.targetAgentId ?? undefined,
    answeredByAgentId: question.answeredByAgentId ?? undefined,
    answeredAt: question.answeredAt?.toISOString(),
    resolvedAt: question.resolvedAt?.toISOString(),
    createdAt: question.createdAt.toISOString()
  };
}

function toTask(task: NonNullable<PrismaTask>): Task {
  return {
    id: task.id,projectId:task.projectId,revision:task.revision,
    title: task.title,
    status: task.status as TaskStatus,
    priority: task.priority,
    currentOwnerAgentId: task.currentOwnerAgentId ?? undefined,
    currentOwnerRole: (task.currentOwnerRole as AgentRole | null) ?? undefined,
    previousStatus: (task.previousStatus as TaskStatus | null) ?? undefined,
    context: {
      goal: task.context?.goal ?? "",
      background: task.context?.background ?? "",
      requirements: parseArray(task.context?.requirements),
      constraints: parseArray(task.context?.constraints),
      handoffNotes: parseArray(task.context?.handoffNotes)
    },
    acceptanceCriteria: task.acceptanceCriteria.map((criterion) => ({
      id: criterion.id,
      description: criterion.description,
      checked: criterion.checked
    })),
    questions: task.questions.map(toTaskQuestion),
    decisions: task.decisions.map((decision) => ({
      id: decision.id,
      decision: decision.decision,
      decidedBy: decision.decidedBy,
      source: decision.source ?? undefined,
      createdAt: decision.createdAt.toISOString()
    })),
    comments: task.comments.map((comment) => ({
      id: comment.id,
      authorType: comment.authorType as "human" | "agent" | "system",
      authorAgentId: comment.authorAgentId ?? undefined,
      body: comment.body,
      createdAt: comment.createdAt.toISOString()
    })),
    leases: task.leases.map((lease) => ({
      id: lease.id,
      agentId: lease.agentId,
      status: lease.status as AgentWorkStatus,
      leaseUntil: lease.leaseUntil?.toISOString(),
      lastHeartbeatAt: lease.lastHeartbeatAt?.toISOString(),
      attempt: lease.attempt
    })),
    artifacts: task.artifacts.map(
      (artifact): TaskArtifact => ({
        id: artifact.id,
        type: artifact.type as TaskArtifact["type"],
        title: artifact.title,
        content: parseUnknown(artifact.content),
        url: artifact.url ?? undefined,
        createdByAgentId: artifact.createdByAgentId ?? undefined,
        createdAt: artifact.createdAt.toISOString()
      })
    ),
    progressReports: task.progressReports.map((report) => ({
      id: report.id,
      agentId: report.agentId,
      workerStatus: report.workerStatus as AgentWorkStatus,
      summary: report.summary,
      nextAction: report.nextAction ?? undefined,
      needsResponse: report.needsResponse,
      expectedResponderRole: (report.expectedResponderRole as AgentRole | null) ?? undefined,
      handoffReady: report.handoffReady,
      continuationPrompt: report.continuationPrompt ?? undefined,
      createdAt: report.createdAt.toISOString()
    })),
    qaReports: task.qaReports.map(
      (report): QaReport => ({
        id: report.id,
        agentId: report.agentId ?? undefined,
        summary: report.summary,
        checkedItems: parseArray(report.checkedItems),
        commandsRun: parseArray(report.commandsRun),
        issuesFound: parseArray(report.issuesFound),
        recommendation: report.recommendation as QaReport["recommendation"],
        createdAt: report.createdAt.toISOString()
      })
    ),
    acceptanceReports: task.acceptanceReports.map(
      (report): AcceptanceReport => ({
        id: report.id,
        agentId: report.agentId ?? undefined,
        summary: report.summary,
        decision: report.decision as AcceptanceReport["decision"],
        reason: report.reason ?? undefined,
        createdAt: report.createdAt.toISOString()
      })
    ),
    transitions: task.transitions.map((transition) => ({
      id: transition.id,
      fromStatus: (transition.fromStatus as TaskStatus | null) ?? undefined,
      toStatus: transition.toStatus as TaskStatus,
      reason: transition.reason ?? undefined,
      requestedChanges: parseArray(transition.requestedChanges),
      actorType: transition.actorType as "human" | "agent" | "system",
      actorAgentId: transition.actorAgentId ?? undefined,
      createdAt: transition.createdAt.toISOString()
    })),
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString()
  };
}

export async function listAgents(projectId?:string) {
  const agents = await prisma.agent.findMany({
    where:{projectId,project:{archived:false}},
    ...agentIncludeArgs,
    orderBy: { name: "asc" }
  });
  return agents.map(toAgent);
}

export async function createAgent(params: {
  projectId?:string;
  name: string;
  provider: AgentProvider;
  model?: string;
  status: AgentStatus;
  roles: AgentRole[];
  capabilities: string[];
  maxConcurrentTasks: number;
  notes?: string;
}) {
  params=agentSchema.parse(params);
  const agent = await prisma.agent.create({
    data: {
      projectId:(await activeProject(params.projectId)).id,
      name: params.name,
      provider: params.provider,
      model: params.model || null,
      status: params.status,
      maxConcurrentTasks: params.maxConcurrentTasks,
      notes: params.notes,
      roles: {
        create: params.roles.map((role) => ({ role }))
      },
      capabilities: {
        create: params.capabilities.map((capability) => ({ capability }))
      }
    },
    ...agentIncludeArgs
  });

  return toAgent(agent);
}

export async function updateAgent(
  id: string,
  params: {
    name: string;
    provider: AgentProvider;
    model?: string;
    status: AgentStatus;
    roles: AgentRole[];
    capabilities: string[];
    maxConcurrentTasks: number;
    notes?: string;
  }
) {
  params=agentSchema.parse(params);
  const agent = await prisma.agent.update({
    where: { id,project:{archived:false} },
    data: {
      name: params.name,
      provider: params.provider,
      model: params.model || null,
      status: params.status,
      maxConcurrentTasks: params.maxConcurrentTasks,
      notes: params.notes,
      roles: {
        deleteMany:{},
        create: params.roles.map((role) => ({ role }))
      },
      capabilities: {
        deleteMany:{},
        create: params.capabilities.map((capability) => ({ capability }))
      }
    },
    ...agentIncludeArgs
  });

  return toAgent(agent);
}

export async function getAgent(id: string) {
  const agent = await prisma.agent.findUnique({
    where: { id,project:{archived:false} },
    ...agentIncludeArgs
  });

  return agent ? toAgent(agent) : undefined;
}

export async function listAgentEvents(params: { projectId?:string; agentId?: string; limit?: number } = {}) {
  const tasks = params.projectId && !params.agentId
    ? await prisma.task.findMany({where: {projectId: params.projectId}, select: {id: true}})
    : [];
  const events = await prisma.agentEvent.findMany({
    where: params.agentId
      ? {
          OR: [{ targetAgentId: params.agentId }, { targetAgent: { id: params.agentId } }]
        }
      : params.projectId ? { OR: [
          { targetAgent: { projectId: params.projectId } },
          { targetAgentId: null, taskId: { in: tasks.map(task => task.id) } }
        ] } : undefined,
    orderBy: { createdAt: "desc" },
    take: params.limit ?? 50
  });

  return events.map(toAgentEvent);
}

export async function listEventsForAgent(agentId: string, limit = 50) {
  const agent = await getAgent(agentId);
  if (!agent) {
    return [];
  }

  const events = await prisma.agentEvent.findMany({
    where: {
      taskId:{in:(await listTasks(agent.projectId)).filter(t=>!managedTask(t)).map(t=>t.id)},
      OR: [{ targetAgentId: agentId }, { targetAgentId:null,targetRole: { in: agent.roles } }]
    },
    orderBy: { createdAt: "desc" },
    take: limit
  });

  return events.map(toAgentEvent);
}

async function emitAgentEvent(prisma:Tx,params: {
  type: string;
  targetAgentId?: string;
  targetRole?: AgentRole;
  taskId?: string;
  questionId?: string;
  reason?: string;
  payload?: unknown;
}) {
  const payload = {
    eventType: params.type,
    agentId: params.targetAgentId,
    role: params.targetRole,
    taskId: params.taskId,
    questionId: params.questionId,
    reason: params.reason,
    ...(typeof params.payload === "object" && params.payload !== null ? params.payload : {})
  };

  const event = await prisma.agentEvent.create({
    data: {
      type: params.type,
      targetAgentId: params.targetAgentId,
      targetRole: params.targetRole,
      taskId: params.taskId,
      questionId: params.questionId,
      reason: params.reason,
      payload: JSON.stringify(payload)
    }
  });

  return toAgentEvent(event);
}

export async function acknowledgeAgentEvent(eventId: string) {
  const event = await prisma.agentEvent.update({
    where: { id: eventId },
    data: { acknowledgedAt: new Date() }
  });

  return toAgentEvent(event);
}

export async function getAgentDeletionBlockers(agentId: string) {
  const tasks = await listTasks();
  return tasks
    .filter(task=>taskHasAgentLease(task, agentId, activeWorkerStatuses) || (managedTask(task)&&task.currentOwnerAgentId===agentId))
    .map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      workerStatus: latestLeaseForAgent(task, agentId)?.status
    }));
}

export async function deleteAgent(agentId: string) {
  return boardWrite(async tx=>{
    const agent=await tx.agent.findUniqueOrThrow({where:{id:agentId}});
    await lockProject(tx,agent.projectId);
    const blocked=await tx.task.count({where:{OR:[
      {leases:{some:{agentId,status:{in:activeWorkerStatuses}}}},
      {currentOwnerAgentId:agentId,OR:[{artifacts:{some:managed}},{id:{startsWith:"job-"}}]},
      {participants:{some:{agentId}},artifacts:{some:{id:{startsWith:"auto:"}}},status:{not:"done"}}
    ]}});
    if(blocked)throw new BoardError("成員仍在任務中，請先完成或解除指派。");
    await tx.task.updateMany({where:{currentOwnerAgentId:agentId},data:{currentOwnerAgentId:null,revision:{increment:1}}});
    await tx.agent.delete({where:{id:agentId}});
  });
}

export async function getAgentByToken(token: string) {
  const agent = await prisma.agent.findUnique({
    where: { apiTokenHash: hashAgentToken(token), project:{archived:false} },
    ...agentIncludeArgs
  });

  if (!agent) {
    return undefined;
  }

  if(agent.status==="active"){
    const updated = await prisma.agent.updateMany({where:{id:agent.id,apiTokenHash:agent.apiTokenHash,status:"active"},
      data:{tokenLastUsedAt:new Date()}});
    if(!updated.count)return undefined;
  }

  return toAgent(agent);
}

export async function resetAgentToken(agentId: string) {
  const token = generateAgentToken();
  await prisma.agent.update({
    where: { id: agentId,project:{archived:false} },
    data: {
      apiTokenHash: hashAgentToken(token),
      tokenLastUsedAt: null
    }
  });

  return token;
}

export async function listTasks(projectId?:string) {
  const tasks = await prisma.task.findMany({
    where:{projectId,project:{archived:false}},
    ...taskIncludeArgs,
    orderBy: [{ priority: "desc" }, { updatedAt: "desc" }]
  });
  return tasks.map(toTask);
}

export async function createTask(params: {
  projectId?:string;
  roomId?: string;
  title: string;
  status: TaskStatus;
  priority: number;
  currentOwnerAgentId?: string;
  currentOwnerRole?: AgentRole;
  goal: string;
  background: string;
  requirements: string[];
  constraints: string[];
  handoffNotes: string[];
  acceptanceCriteria: string[];
}) {
  params={...params,...taskSchema.parse(params)};
  const project=await activeProject(params.projectId,params.roomId);
  return prisma.$transaction(async prisma=>{
    await lockProject(prisma,project.id);
    if(params.currentOwnerAgentId)await member(prisma,project.id,params.currentOwnerAgentId,params.currentOwnerRole);
    const task = await prisma.task.create({
      data: {
        projectId:project.id,
        title: params.title,
        roomId: params.roomId,
        status: params.status,
        priority: params.priority,
        currentOwnerAgentId: params.currentOwnerAgentId || null,
        currentOwnerRole: params.currentOwnerRole || null,
        context: {
          create: {
            goal: params.goal,
            background: params.background,
            requirements: JSON.stringify(params.requirements),
            constraints: JSON.stringify(params.constraints),
            handoffNotes: JSON.stringify(params.handoffNotes)
          }
        },
        acceptanceCriteria: {
          create: params.acceptanceCriteria.map((description) => ({ description }))
        },
        transitions: {
          create: {
            toStatus: params.status,
            actorType: "human",
            reason: "Task created"
          }
        }
      },
      ...taskIncludeArgs
    });

    return toTask(task);
  });
}

export async function updateTask(params: {
  revision:number;
  id: string;
  title: string;
  priority: number;
  currentOwnerAgentId?: string;
  currentOwnerRole?: AgentRole;
  goal: string;
  background: string;
  requirements: string[];
  constraints: string[];
  handoffNotes: string[];
}) {
  taskSchema.parse(params);
  return boardWrite(async prisma=>{
    const locked=await lockTask(prisma,params.id,"board",params.revision);
    if(params.currentOwnerAgentId)await member(prisma,locked.projectId,params.currentOwnerAgentId,params.currentOwnerRole);
    if(locked.currentOwnerAgentId!==(params.currentOwnerAgentId||null)||locked.currentOwnerRole!==(params.currentOwnerRole||null))
      await closeLeases(prisma,locked.id);
    await writeState(prisma,locked,{
        title: params.title,
        priority: params.priority,
        currentOwnerAgentId: params.currentOwnerAgentId || null,
        currentOwnerRole: params.currentOwnerRole || null,
        context: {
          upsert: {
            create: {
              goal: params.goal,
              background: params.background,
              requirements: JSON.stringify(params.requirements),
              constraints: JSON.stringify(params.constraints),
              handoffNotes: JSON.stringify(params.handoffNotes)
            },
            update: {
              goal: params.goal,
              background: params.background,
              requirements: JSON.stringify(params.requirements),
              constraints: JSON.stringify(params.constraints),
              handoffNotes: JSON.stringify(params.handoffNotes)
            }
          }
        }
    });
    const task=await prisma.task.findUniqueOrThrow({where:{id:params.id},...taskIncludeArgs});

    return toTask(task);
  });
}

export async function addAcceptanceCriterion(taskId: string, description: string) {
  fieldText.parse(description);
  return boardWrite(async prisma=>{
    await lockTask(prisma,taskId,"board");
    await prisma.acceptanceCriteria.create({
      data: { taskId, description }
    });
  });
}

export async function setAcceptanceCriterionChecked(taskId:string, id: string, checked: boolean) {
  return boardWrite(async prisma=>{
    await lockTask(prisma,taskId,"board");
    await prisma.acceptanceCriteria.update({
      where: { id,taskId },
      data: { checked }
    });
  });
}

export async function addTaskQuestion(params: {
  taskId: string;
  question: string;
  askedByAgentId?: string;
  targetRole?: AgentRole;
  targetAgentId?: string;
}) {
  fieldText.parse(params.question);
  roles.optional().parse(params.targetRole);
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    if(params.askedByAgentId)await worker(prisma,task,params.askedByAgentId);
    if(params.targetAgentId)await member(prisma,task.projectId,params.targetAgentId,params.targetRole);
    const question = await prisma.taskQuestion.create({
      data: {
        taskId: params.taskId,
        question: params.question,
        askedByAgentId: params.askedByAgentId,
        targetRole: params.targetRole,
        targetAgentId: params.targetAgentId
      }
    });

    await emitAgentEvent(prisma,{
      type: "question_created",
      targetAgentId: params.targetAgentId,
      targetRole: params.targetRole,
      taskId: params.taskId,
      questionId: question.id,
      reason: "A question is targeted to this agent or role.",
      payload: { question: params.question }
    });

    return toTaskQuestion(question);
  });
}

export async function answerTaskQuestion(params: {
  taskId?:string;projectId?:string;
  id: string;
  answer: string;
  answeredByAgentId?: string;
  resolve?: boolean;
  createDecision?: boolean;
  decidedBy?: string;
  source?: string;
}) {
  fieldText.parse(params.answer);
  return boardWrite(async prisma=>{
    await checkQuestion(prisma,params);
    const question = await prisma.taskQuestion.update({
      where: { id: params.id },
      data: {
        answer: params.answer,
        status: "answered",
        answeredByAgentId: params.answeredByAgentId,
        answeredAt: new Date(),
        resolvedAt: params.resolve === false ? null : new Date()
      }
    });

    if (params.createDecision) {
      await prisma.taskDecision.create({
        data: {
          taskId: question.taskId,
          decision: params.answer,
          decidedBy: params.decidedBy ?? "human",
          source: params.source ?? `question:${question.id}`
        }
      });
    }

    if (question.askedByAgentId) {
      await emitAgentEvent(prisma,{
        type: "question_answered",
        targetAgentId: question.askedByAgentId,
        taskId: question.taskId,
        questionId: question.id,
        reason: "A question asked by this agent was answered.",
        payload: { answer: params.answer }
      });
    }

    return toTaskQuestion(question);
  });
}

export async function resolveTaskQuestion(params: { taskId:string; answeredByAgentId:string; id: string; resolved: boolean }) {
  return boardWrite(async prisma=>{
    await checkQuestion(prisma,params);
    const question = await prisma.taskQuestion.update({
      where: { id: params.id },
      data: {
        status: params.resolved ? "answered" : "open",
        resolvedAt: params.resolved ? new Date() : null
      }
    });

    return toTaskQuestion(question);
  });
}

async function checkQuestion(tx:Tx,params:{id:string;taskId?:string;projectId?:string;answeredByAgentId?:string;createDecision?:boolean}){
  const q=await tx.taskQuestion.findUnique({where:{id:params.id,taskId:params.taskId}});
  if(!q)throw new BoardError("問題未找到。",404);
  const task=await lockTask(tx,q.taskId,"board");
  if(params.projectId&&params.projectId!==task.projectId)throw new BoardError("專案不符。",403);
  if(params.answeredByAgentId){
    const a=await member(tx,task.projectId,params.answeredByAgentId,params.createDecision?"pm":undefined);
    if(q.targetAgentId?q.targetAgentId!==a.id:!a.roles.includes(q.targetRole as AgentRole))
      throw new BoardError("此問題未指派給你。",403);
  }
}

export async function listQuestionsForAgent(agentId: string) {
  const agent = await getAgent(agentId);
  if (!agent) {
    return [];
  }

  const questions = await prisma.taskQuestion.findMany({
    where: {
      status: "open",task:{projectId:agent.projectId,project:{archived:false},artifacts:{none:managed},NOT:{id:{startsWith:"job-"}}},
      OR: [
        { targetAgentId: agentId },
        { targetAgentId:null,targetRole: { in: agent.roles } }
      ]
    },
    orderBy: { createdAt: "asc" }
  });

  return questions.map(toTaskQuestion);
}

export async function addTaskDecision(params: {
  agentId?:string;
  taskId: string;
  decision: string;
  decidedBy: string;
  source?: string;
}) {
  fieldText.parse(params.decision);
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    if(params.agentId)await worker(prisma,task,params.agentId,"pm");
    const decision = await prisma.taskDecision.create({
      data: {
        taskId: params.taskId,
        decision: params.decision,
        decidedBy: params.decidedBy,
        source: params.source
      }
    });

    return {
      id: decision.id,
      decision: decision.decision,
      decidedBy: decision.decidedBy,
      source: decision.source ?? undefined,
      createdAt: decision.createdAt.toISOString()
    };
  });
}

async function addQaReport(prisma:Tx,params: {
  taskId: string;
  agentId?: string;
  summary: string;
  checkedItems: string[];
  commandsRun: string[];
  issuesFound: string[];
  recommendation: QaReport["recommendation"];
}) {
  const report = await prisma.qaReport.create({
    data: {
      taskId: params.taskId,
      agentId: params.agentId,
      summary: params.summary,
      checkedItems: JSON.stringify(params.checkedItems),
      commandsRun: JSON.stringify(params.commandsRun),
      issuesFound: JSON.stringify(params.issuesFound),
      recommendation: params.recommendation
    }
  });

  return {
    id: report.id,
    agentId: report.agentId ?? undefined,
    summary: report.summary,
    checkedItems: parseArray(report.checkedItems),
    commandsRun: parseArray(report.commandsRun),
    issuesFound: parseArray(report.issuesFound),
    recommendation: report.recommendation as QaReport["recommendation"],
    createdAt: report.createdAt.toISOString()
  };
}

async function addAcceptanceReport(prisma:Tx,params: {
  taskId: string;
  agentId?: string;
  summary: string;
  decision: AcceptanceReport["decision"];
  reason?: string;
}) {
  const report = await prisma.acceptanceReport.create({
    data: {
      taskId: params.taskId,
      agentId: params.agentId,
      summary: params.summary,
      decision: params.decision,
      reason: params.reason
    }
  });

  return {
    id: report.id,
    agentId: report.agentId ?? undefined,
    summary: report.summary,
    decision: report.decision as AcceptanceReport["decision"],
    reason: report.reason ?? undefined,
    createdAt: report.createdAt.toISOString()
  };
}

export async function submitQaReport(params: {
  taskId: string;
  agentId?: string;
  summary: string;
  checkedItems: string[];
  commandsRun: string[];
  issuesFound: string[];
  recommendation: QaReport["recommendation"];
  actorType?: "human" | "agent" | "system";
}) {
  fieldText.parse(params.summary);
  qaResult.parse(params.recommendation);
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    if(task.status!=="qa")throw new BoardError("任務階段已變更。");
    if(params.actorType==="agent")await worker(prisma,task,params.agentId!,"qa");
    else if(params.agentId)await member(prisma,task.projectId,params.agentId,"qa");

    const report = await addQaReport(prisma,params);

    if (params.recommendation === "pass") {
      await transitionIn(prisma,task,{
        taskId: params.taskId,
        toStatus: "acceptance",
        reason: "QA report recommendation: pass",
        actorType: params.actorType ?? "agent",
        actorAgentId: params.agentId
      });
    }

    if (params.recommendation === "fail") {
      await transitionIn(prisma,task,{
        taskId: params.taskId,
        toStatus: "development",
        reason: params.summary,
        requestedChanges: params.issuesFound,
        actorType: params.actorType ?? "agent",
        actorAgentId: params.agentId
      });
    }

    return report;
  });
}

export async function submitAcceptanceReport(params: {
  taskId: string;
  agentId?: string;
  summary: string;
  decision: AcceptanceReport["decision"];
  reason?: string;
  actorType?: "human" | "agent" | "system";
}) {
  fieldText.parse(params.summary);
  acceptanceResult.parse(params.decision);
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    if(task.status!=="acceptance")throw new BoardError("任務階段已變更。");
    if(params.actorType==="agent")await worker(prisma,task,params.agentId!,"pm");
    else if(params.agentId)await member(prisma,task.projectId,params.agentId,"pm");

    const report = await addAcceptanceReport(prisma,params);

    if (params.decision === "accepted") {
      await transitionIn(prisma,task,{
        taskId: params.taskId,
        toStatus: "done",
        reason: "PM acceptance accepted",
        actorType: params.actorType ?? "agent",
        actorAgentId: params.agentId
      });
    }

    if (params.decision === "rejected" || params.decision === "needs_more_qa") {
      await transitionIn(prisma,task,{
        taskId: params.taskId,
        toStatus: "qa",
        reason: params.reason ?? params.summary,
        actorType: params.actorType ?? "agent",
        actorAgentId: params.agentId
      });
    }

    return report;
  });
}

export async function getTask(id: string, prisma:Tx=client) {
  const task = await prisma.task.findUnique({
    where: { id,project:{archived:false} },
    ...taskIncludeArgs
  });

  return task ? toTask(task) : undefined;
}

export async function listAvailableTasks(agentId: string) {
  const agent = await getAgent(agentId);
  if (!agent || agent.status !== "active") {
    return [];
  }

  const tasks = await listTasks(agent.projectId);
  return tasks.filter(task=>workerVisible(agent,task)&&activeTaskStatuses.includes(task.status)&&
    !taskHasAgentLease(task,agent.id,activeWorkerStatuses));
}

export async function listCurrentTasksForAgent(agentId: string) {
  const agent=await getAgent(agentId);
  if(!agent||agent.status!=="active")return [];
  const tasks = (await listTasks(agent.projectId)).filter(
    (task) => !managedTask(task) && canWork(agent,task) &&
      task.currentOwnerAgentId === agentId &&
      task.status !== "done" &&
      taskHasAgentLease(task, agentId, activeWorkerStatuses)
  );

  return sortTasksForWorker(agentId, tasks);
}

export async function getAgentInbox(agentId: string) {
  const agent = await getAgent(agentId);
  if (!agent) {
    return undefined;
  }

  const [currentTasks, availableTasks, questions, workloads] = await Promise.all([
    listCurrentTasksForAgent(agentId),
    listAvailableTasks(agentId),
    listQuestionsForAgent(agentId),
    getAgentWorkloads(agent.projectId)
  ]);
  const workload = workloads.find((item) => item.agent.id === agentId);
  const queuedTasks = currentTasks.filter((task) => taskHasAgentLease(task, agentId, ["queued"]));
  const waitingTasks = currentTasks.filter((task) =>
    taskHasAgentLease(task, agentId, ["waiting_for_pm", "waiting_for_engineer", "waiting_for_human", "waiting_for_qa", "blocked"])
  );
  const capacity = workload
    ? {
        used: workload.capacityUsedCount,
        limit: agent.maxConcurrentTasks,
        available: workload.capacity
      }
    : {
        used: 0,
        limit: agent.maxConcurrentTasks,
        available: agent.maxConcurrentTasks
      };

  let recommendedNextAction: "answer_question" | "resume_current_task" | "claim_available_task" | "wait" = "wait";
  let recommendedReason = "No current work or matching available task.";
  let recommendedTaskId: string | undefined;
  let recommendedQuestionId: string | undefined;

  if (questions.length > 0) {
    recommendedNextAction = "answer_question";
    recommendedQuestionId = questions[0].id;
    recommendedReason = "A question is targeted to this agent or one of its roles.";
  } else if (currentTasks.length > 0 && (currentTasks.length>queuedTasks.length || capacity.available>0)) {
    recommendedNextAction = "resume_current_task";
    recommendedTaskId = currentTasks[0].id;
    recommendedReason = "This agent has a current resumable task.";
  } else if (capacity.available > 0 && availableTasks.length > 0) {
    recommendedNextAction = "claim_available_task";
    recommendedTaskId = availableTasks[0].id;
    recommendedReason = "The agent has capacity and matching available work.";
  } else if (availableTasks.length > 0 || queuedTasks.length > 0) {
    recommendedNextAction = "wait";
    recommendedTaskId = availableTasks[0].id;
    recommendedReason = "Matching work exists, but the agent has no free capacity.";
  }

  return {
    agent,
    capacity,
    recommendedNextAction,
    recommendedReason,
    recommendedTaskId,
    recommendedQuestionId,
    currentTasks,
    availableTasks,
    queuedTasks,
    waitingTasks,
    questions
  };
}

type Transition = {
  taskId: string;
  toStatus: TaskStatus;
  reason?: string;
  requestedChanges?: string[];
  actorType?: "human" | "agent" | "system";
  actorAgentId?: string;
}
export function transitionTask(params:Transition & {revision:number}){
  transitionSchema.parse(params);
  return boardWrite(async tx=>{
    const task=await lockTask(tx,params.taskId,"board",params.revision);
    return transitionIn(tx,task,{...params,actorType:"human",actorAgentId:undefined});
  });
}

type Locked = Awaited<ReturnType<typeof lockTask>>;
async function transitionIn(prisma:Tx, task:Locked, params:Transition){
  const status=task.status as TaskStatus;
  if (!canTransition(status, params.toStatus)) {
    throw new BoardError("任務階段不允許這項變更。");
  }

  const nextRole=({qa:"qa",development:"engineer",acceptance:"pm"} as Partial<Record<TaskStatus, AgentRole>>)[params.toStatus];
  const handoff=params.toStatus==="done"||!!nextRole&&nextRole!==task.currentOwnerRole;
  if(handoff)await closeLeases(prisma,task.id);
  await writeState(prisma,task,{
      ...(handoff?{currentOwnerAgentId:null,currentOwnerRole:nextRole??null}:{}),
      status: params.toStatus,
      previousStatus: params.toStatus === "blocked" || params.toStatus === "stalled" ? status : task.previousStatus,
      transitions: {
        create: {
          fromStatus: status,
          toStatus: params.toStatus,
          reason: params.reason,
          requestedChanges: params.requestedChanges ? JSON.stringify(params.requestedChanges) : undefined,
          actorType: params.actorType ?? "human",
          actorAgentId: params.actorAgentId
        }
      }
  });

  const updated = await getTask(params.taskId,prisma);
  if (!updated) {
    throw new BoardError("Task not found after transition");
  }

  await emitAgentEvent(prisma,{
    type: "task_transitioned",
    targetAgentId: updated.currentOwnerAgentId,
    targetRole: updated.currentOwnerRole,
    taskId: updated.id,
    reason: params.reason ?? `Task moved from ${status} to ${params.toStatus}.`,
    payload: {
      fromStatus: status,
      toStatus: params.toStatus,
      requestedChanges: params.requestedChanges ?? []
    }
  });

  return updated;
}

function canWork(agent:Agent,task:{currentOwnerAgentId?:string|null;currentOwnerRole?:string|null;status:string}){
  const role=task.currentOwnerRole;
  if(task.currentOwnerAgentId && task.currentOwnerAgentId!==agent.id)return false;
  if(!agent.roles.some(r=>r!=="observer")||role==="observer")return false;
  if(role && !agent.roles.includes(role as AgentRole))return false;
  if(task.status==="qa")return agent.roles.includes("qa");
  if(task.status==="acceptance")return agent.roles.includes("pm");
  if(task.status==="development")return agent.roles.includes(role==="reviewer"?"reviewer":"engineer");
  return Boolean(role || task.currentOwnerAgentId || agent.roles.includes("pm"));
}

export function workerVisible(agent:Agent,task:Task){
  return agent.projectId===task.projectId && !managedTask(task) && canWork(agent,task) &&
    (activeTaskStatuses.includes(task.status)||task.currentOwnerAgentId===agent.id);
}

async function member(tx:Tx,projectId:string,id:string,role?:AgentRole){
  const row=await tx.agent.findUnique({where:{id,projectId,status:"active"},...agentIncludeArgs});
  if(!row||role&&!row.roles.some(r=>r.role===role))throw new BoardError("成員或角色未授權。",403);
  return toAgent(row);
}

async function worker(tx:Tx,task:Locked,id:string,role?:AgentRole,acquire=false){
  const agent=await member(tx,task.projectId,id,role);
  if(!canWork(agent,task))throw new BoardError("這項工作未指派給此成員或角色。",403);
  if(!activeTaskStatuses.includes(task.status as TaskStatus))throw new BoardError("工作尚未開放。");
  if(!acquire){
    const lease=task.leases.find(l=>l.agentId===id);
    if(task.currentOwnerAgentId!==id||!lease?.leaseUntil||lease.leaseUntil<=new Date()||
      !capacityWorkerStatuses.includes(lease.status as AgentWorkStatus))
      throw new BoardError("請先領取工作，或重新取得有效租約。",403);
  }
  return agent;
}

function closeLeases(tx:Tx,taskId:string){
  return tx.taskLease.updateMany({where:{taskId,status:{in:activeWorkerStatuses}},
    data:{leaseUntil:null,status:"released"}});
}

async function updateLease(tx:Tx,task:Locked,agentId:string,status:AgentWorkStatus){
  const now=new Date();
  const ended=["released","completed","failed"].includes(status);
  const data={status,leaseUntil:ended?null:new Date(now.getTime()+1800000),lastHeartbeatAt:now};
  const taskId=task.id;
  const lease=await tx.taskLease.upsert({
    where:{taskId_agentId:{taskId,agentId}},
    create:{taskId,agentId,...data,attempt:task.leases.length+1},update:data
  });
  await writeState(tx,task,{currentOwnerAgentId:status==="released"?null:agentId});
  return {...lease,status,leaseUntil:lease.leaseUntil?.toISOString(),lastHeartbeatAt:now.toISOString()};
}

async function capacity(tx:Tx,agent:Agent,taskId:string){
  const used=await tx.taskLease.count({where:{agentId:agent.id,taskId:{not:taskId},
    task:{status:{not:"done"},currentOwnerAgentId:agent.id},status:{in:capacityWorkerStatuses}}});
  return used<agent.maxConcurrentTasks;
}

export async function acknowledgeTask(params: {
  taskId: string;
  agentId: string;
  understanding?: string;
  plan?: string[];
  confidence?: number;
  blockers?: string[];
}) {
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    await worker(prisma,task,params.agentId);
    const lease = await updateLease(prisma, task, params.agentId, "acknowledged");

    if (params.understanding || params.plan?.length || params.blockers?.length || typeof params.confidence === "number") {
      await prisma.taskArtifact.create({
        data: {
          taskId: params.taskId,
          createdByAgentId: params.agentId,
          type: "plan",
          title: "Structured understanding",
          content: JSON.stringify({
            understanding: params.understanding,
            plan: params.plan ?? [],
            confidence: params.confidence,
            blockers: params.blockers ?? []
          })
        }
      });
    }

    await prisma.taskComment.create({
      data: {
        taskId: params.taskId,
        authorType: "agent",
        authorAgentId: params.agentId,
        body: params.understanding ? `Acknowledged: ${params.understanding}` : "Task acknowledged."
      }
    });

    return lease;
  });
}

export async function claimTask(params: { taskId: string; agentId: string }) {
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    const agent=await worker(prisma,task,params.agentId,undefined,true);
    const previous=task.leases.find(l=>l.agentId===agent.id);
    if(previous?.leaseUntil && previous.leaseUntil>new Date() && capacityWorkerStatuses.includes(previous.status as AgentWorkStatus)
      && previous.status!=="assigned")return {lease:previous,queued:false};
    if(!await capacity(prisma,agent,task.id)){
      const lease = await updateLease(prisma, task, params.agentId, "queued");
      await prisma.taskComment.create({
        data: {
          taskId: params.taskId,
          authorType: "system",
          body: `${agent.name} is at max concurrency. Task queued instead of claimed.`
        }
      });
      return { lease, queued: true };
    }

    const lease = await updateLease(prisma, task, params.agentId, "claimed");
    await prisma.taskComment.create({
      data: {
        taskId: params.taskId,
        authorType: "agent",
        authorAgentId: params.agentId,
        body: "Task claimed."
      }
    });
    return { lease, queued: false };
  });
}

export async function heartbeatTask(params: { taskId: string; agentId: string; note?: string }) {
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    await worker(prisma,task,params.agentId);
    const lease = await updateLease(prisma, task, params.agentId, "in_progress");

    if (params.note) {
      await prisma.taskComment.create({
        data: {
          taskId: params.taskId,
          authorType: "agent",
          authorAgentId: params.agentId,
          body: `Heartbeat: ${params.note}`
        }
      });
    }

    return lease;
  });
}

export async function releaseTask(params: { taskId: string; agentId: string; reason?: string }) {
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    const queued=task.leases.some(l=>l.agentId===params.agentId&&l.status==="queued");
    await worker(prisma,task,params.agentId,undefined,queued);
    const lease = await updateLease(prisma, task, params.agentId, "released");

    await prisma.taskComment.create({
      data: {
        taskId: params.taskId,
        authorType: "agent",
        authorAgentId: params.agentId,
        body: params.reason ? `Released: ${params.reason}` : "Task released."
      }
    });

    return lease;
  });
}

export async function reportProgress(params: {
  taskId: string;
  agentId: string;
  workerStatus: AgentWorkStatus;
  summary: string;
  nextAction?: string;
  needsResponse: boolean;
  expectedResponderRole?: AgentRole;
  handoffReady: boolean;
  continuationPrompt?: string;
}) {
  return boardWrite(async prisma=>{
    const task=await lockTask(prisma,params.taskId,"board");
    await worker(prisma,task,params.agentId);
    const report = await prisma.progressReport.create({
      data: {
        taskId: params.taskId,
        agentId: params.agentId,
        workerStatus: params.workerStatus,
        summary: params.summary,
        nextAction: params.nextAction,
        needsResponse: params.needsResponse,
        expectedResponderRole: params.expectedResponderRole,
        handoffReady: params.handoffReady,
        continuationPrompt: params.continuationPrompt
      }
    });

    await updateLease(prisma, task, params.agentId, params.workerStatus);

    await prisma.taskArtifact.create({
      data: {
        taskId: params.taskId,
        createdByAgentId: params.agentId,
        type: params.handoffReady ? "implementation_summary" : "plan",
        title: params.handoffReady ? "Handoff-ready progress report" : "Progress report",
        content: JSON.stringify({
          workerStatus: params.workerStatus,
          summary: params.summary,
          nextAction: params.nextAction,
          needsResponse: params.needsResponse,
          expectedResponderRole: params.expectedResponderRole,
          handoffReady: params.handoffReady,
          continuationPrompt: params.continuationPrompt
        })
      }
    });

    await prisma.taskComment.create({
      data: {
        taskId: params.taskId,
        authorType: "agent",
        authorAgentId: params.agentId,
        body: params.needsResponse
          ? `Waiting for ${params.expectedResponderRole ?? "response"}: ${params.summary}`
          : `Progress reported: ${params.summary}`
      }
    });

    return {
      id: report.id,
      agentId: report.agentId,
      workerStatus: report.workerStatus as AgentWorkStatus,
      summary: report.summary,
      nextAction: report.nextAction ?? undefined,
      needsResponse: report.needsResponse,
      expectedResponderRole: (report.expectedResponderRole as AgentRole | null) ?? undefined,
      handoffReady: report.handoffReady,
      continuationPrompt: report.continuationPrompt ?? undefined,
      createdAt: report.createdAt.toISOString()
    };
  });
}

export async function listDispatchCandidates(projectId?:string) {
  const tasks = await listTasks(projectId);
  return tasks.filter(
    (task) =>
      !managedTask(task) &&
      activeTaskStatuses.includes(task.status) &&
      Boolean(task.currentOwnerRole) &&
      !task.currentOwnerAgentId
  );
}

export async function getAgentWorkloads(projectId?:string) {
  const [agents, tasks] = await Promise.all([listAgents(projectId), listTasks(projectId)]);

  return agents.map((agent) => {
    const activeTasks = tasks.filter(
      (task) =>
        task.currentOwnerAgentId === agent.id &&
        task.status !== "done" &&
        taskHasAgentLease(task, agent.id, activeWorkerStatuses)
    );
    const capacityUsedTasks = tasks.filter(
      (task) =>
        task.currentOwnerAgentId === agent.id &&
        task.status !== "done" &&
        taskHasAgentLease(task, agent.id, capacityWorkerStatuses)
    );

    return {
      agent,
      activeTaskCount: activeTasks.length,
      capacityUsedCount: capacityUsedTasks.length,
      capacity: Math.max(agent.maxConcurrentTasks - capacityUsedTasks.length, 0),
      activeTasks: sortTasksForWorker(agent.id, activeTasks),
      capacityUsedTasks
    };
  });
}

export async function dispatchTasks(projectId:string) {
  return boardWrite(async tx=>{
    await lockProject(tx,projectId);
    const agents=(await tx.agent.findMany({where:{projectId,status:"active"},...agentIncludeArgs})).map(toAgent);
    const tasks=await tx.task.findMany({where:{projectId,currentOwnerAgentId:null,
      status:{in:activeTaskStatuses},currentOwnerRole:{not:null},artifacts:{none:managed},
      NOT:{id:{startsWith:"job-"}}},include:{leases:true,artifacts:{select:{id:true}}},
      orderBy:[{priority:"desc"},{updatedAt:"asc"},{id:"asc"}]});
    const loads=await Promise.all(agents.map(async agent=>({agent,free:agent.maxConcurrentTasks-
      await tx.taskLease.count({where:{agentId:agent.id,status:{in:capacityWorkerStatuses},
        task:{status:{not:"done"},currentOwnerAgentId:agent.id}}})})));
    const results=[];
    for(const task of tasks){
      const best=loads.filter(x=>canWork(x.agent,task)).sort((a,b)=>b.free-a.free||a.agent.id.localeCompare(b.agent.id))[0];
      const base={taskId:task.id,title:task.title};
      if(!best){
        results.push({...base,status:"skipped",reason:"沒有符合角色的啟用成員。"});
        continue;
      }
      const status=best.free>0?"assigned":"queued";
      const agentId=best.agent.id;
      if(best.free>0)best.free--;
      await updateLease(tx,task,agentId,status);
      const reason=best.agent.name+(status==="assigned"?" 已取得任務。":" 已排隊等候。");
      await emitAgentEvent(tx,{type:"task_"+status,targetAgentId:agentId,taskId:task.id,reason,
        payload:{title:task.title,status:task.status,priority:task.priority,ownerRole:task.currentOwnerRole,workerStatus:status}});
      await tx.taskComment.create({data:{taskId:task.id,authorType:"system",body:reason}});
      results.push({...base,status,agentId,agentName:best.agent.name,reason});
    }
    return results;
  });
}

export async function scanWatchdog(now:Date,projectId:string) {
  return boardWrite(async tx=>{
    await lockProject(tx,projectId);
    const expired={status:{in:activeWorkerStatuses},leaseUntil:{lt:now}};
    const tasks=await tx.task.findMany({where:{projectId,status:{notIn:["done","stalled"]},
      leases:{some:expired},artifacts:{none:managed},NOT:{id:{startsWith:"job-"}}},
      include:{leases:{where:expired}}});
    const results=[];
    for(const task of tasks){
      const lease=task.leases.find(l=>l.agentId===task.currentOwnerAgentId);
      if(!lease)continue;
      const claimed=await tx.taskLease.updateMany({where:{id:lease.id,...expired},
        data:{status:"released",leaseUntil:null}});
      if(!claimed.count)continue;
      const reason="租約到期，請確認後接續工作。";
      await writeState(tx,task,{previousStatus:task.status,status:"stalled",
        comments:{create:{authorType:"system",body:reason}},
        transitions:{create:{fromStatus:task.status,toStatus:"stalled",actorType:"system",reason}}});
      await emitAgentEvent(tx,{type:"task_stalled",targetAgentId:lease.agentId,taskId:task.id,reason});
      results.push({taskId:task.id,title:task.title,fromStatus:task.status,toStatus:"stalled",expiredLeaseCount:1,reason});
    }
    return results;
  });
}
