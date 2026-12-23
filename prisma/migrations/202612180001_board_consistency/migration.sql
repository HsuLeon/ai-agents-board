-- Stop on duplicate legacy values. Never discard historical data to force an upgrade.
BEGIN;
ALTER TABLE "Task" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentEvent" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "claimedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Agent_apiTokenHash_key" ON "Agent"("apiTokenHash");
CREATE UNIQUE INDEX "TaskLease_taskId_agentId_key" ON "TaskLease"("taskId","agentId");
CREATE INDEX "TaskLease_agentId_status_idx" ON "TaskLease"("agentId","status");
CREATE INDEX "TaskArtifact_taskId_idx" ON "TaskArtifact"("taskId");
CREATE INDEX "AgentEvent_targetAgentId_acknowledgedAt_idx" ON "AgentEvent"("targetAgentId","acknowledgedAt");
CREATE INDEX "AgentEvent_publishStatus_createdAt_idx" ON "AgentEvent"("publishStatus","createdAt");
COMMIT;
