import {
  formatProgressLogEntry,
  type DoneEvent,
  type PlanEvent,
  type SessionApprovalInfo,
  type Subtask,
  type WorkerTaskOutput,
} from "@orchestrator/shared";
import { sumTokenUsage } from "../../../utils/token-usage";
import type {
  RunnerPort,
  SessionStagingHandle,
  SessionStagingPort,
  StrategyContext,
} from "../orchestrator.ports";
import type { SessionRepository } from "../../sessions/session.port";

export interface PlanExecutionServiceDeps {
  runner: RunnerPort;
  sessions: SessionRepository;
  staging?: SessionStagingPort;
}

export class PlanExecutionService {
  private readonly runner: RunnerPort;
  private readonly sessions: SessionRepository;
  private readonly staging?: SessionStagingPort;

  constructor(deps: PlanExecutionServiceDeps) {
    this.runner = deps.runner;
    this.sessions = deps.sessions;
    this.staging = deps.staging;
  }

  async execute(
    ctx: StrategyContext,
    strategy: "single-worker" | "full-dag",
    plan: PlanEvent,
  ): Promise<void> {
    this.sessions.setPlan(ctx.sessionId, plan, ctx.turnId);
    await ctx.emit("plan", plan);

    let staging: SessionStagingHandle | null = null;
    let keepStaging = false;

    if (ctx.input.requireApproval) {
      if (!this.staging) {
        throw new Error("Session staging port is not configured.");
      }
      staging = await this.staging.createStaging(
        ctx.input.repoPath,
        ctx.sessionId,
      );
    }

    try {
      const targetRepoPath = staging ? staging.path : ctx.input.repoPath;
      const isolateWithoutGit = staging
        ? staging.strategyId === "temp-copy"
        : ctx.input.isolateWithoutGit;

      const execution = await this.runner.runPlan(plan, targetRepoPath, {
        isolateWithoutGit,
        signal: ctx.signal,
        callbacks: {
          onTaskStart: (task: Subtask, workerId: string, meta) => {
            this.sessions.startSubtask(
              ctx.sessionId,
              task.id,
              task.title,
              workerId,
              ctx.turnId,
            );
            void ctx.emit("task:start", {
              taskId: task.id,
              title: task.title,
              group: meta.group,
              model: meta.model,
            });
          },
          onTaskProgress: (taskId, entry) => {
            this.sessions.appendSubtaskLog(
              ctx.sessionId,
              taskId,
              formatProgressLogEntry(entry),
              ctx.turnId,
            );
            void ctx.emit("task:progress", { taskId, entry });
          },
          onTaskComplete: (task: Subtask, result: WorkerTaskOutput) => {
            this.sessions.completeSubtask(
              ctx.sessionId,
              task.id,
              result,
              ctx.turnId,
            );
            void ctx.emit("task:complete", { taskId: task.id, result });
          },
          onTaskSkipped: (task, workerId, meta, failedDependencies, result) => {
            const reason = result.error ?? "DEPENDENCY_FAILED";
            this.sessions.skipSubtask(
              ctx.sessionId,
              task.id,
              task.title,
              workerId,
              reason,
              ctx.turnId,
            );
            void ctx.emit("task:skipped", {
              taskId: task.id,
              title: task.title,
              reason,
              failedDependencies,
              group: meta.group,
              model: meta.model,
            });
          },
        },
      });

      if (ctx.signal?.aborted) {
        throw new Error("Execution aborted by client.");
      }

      let pendingApproval: SessionApprovalInfo | null = null;
      if (staging && execution.success) {
        pendingApproval = await staging.inspectChanges();
        if (pendingApproval) {
          keepStaging = true;
          this.sessions.setApproval(ctx.sessionId, pendingApproval);
        }
      }

      const durationMs = ctx.timer.elapsedMs();
      const totalUsage = sumTokenUsage([
        ctx.decision.usage,
        plan.usage,
        ...Object.values(execution.results).map((r) => r.usage),
      ]);
      const donePayload: DoneEvent = {
        sessionId: ctx.sessionId,
        strategy,
        success: execution.success,
        ...(pendingApproval
          ? {
              awaitingApproval: true,
              changedFiles: pendingApproval.changedFiles,
            }
          : {}),
        results: execution.results,
        durationMs,
        usage: totalUsage,
      };

      const finalStatus = !execution.success
        ? "failed"
        : pendingApproval
          ? "awaiting_approval"
          : "completed";

      this.sessions.completeSession(
        ctx.sessionId,
        donePayload,
        durationMs,
        finalStatus,
        ctx.turnId,
      );
      await ctx.emit("done", donePayload);
    } finally {
      if (staging && !keepStaging) {
        try {
          await staging.cleanup();
        } catch (cleanupErr) {
          console.error(
            `[PlanExecutionService] Failed to cleanup staging for session ${ctx.sessionId}:`,
            cleanupErr,
          );
        }
      }
    }
  }
}
