import {
  formatProgressLogEntry,
  type DoneEvent,
  type ExecutionPlan,
  type PlanEvent,
  type SessionApprovalInfo,
  type Subtask,
  type TokenUsage,
  type WorkerTaskOutput,
} from "@orchestrator/shared";
import { ensureNotAborted } from "../../../utils/abort";
import { sumTokenUsage } from "../../../utils/token-usage";
import type { SessionRepository } from "../../sessions/session.port";
import {
  runVerificationSuite,
  selectNativeCodeWorker,
} from "../../worker/verify-repair";
import type {
  PlannerPort,
  RouterPort,
  RunnerCallbacks,
  RunnerPort,
  SessionStagingHandle,
  SessionStagingPort,
  StrategyContext,
} from "../orchestrator.ports";

const MAX_REPAIR_ITERATIONS = 1;

export interface PlanExecutionServiceDeps {
  runner: RunnerPort;
  sessions: SessionRepository;
  staging?: SessionStagingPort;
  router?: RouterPort;
  planner?: PlannerPort;
}

function prefixPlanSubtasks(plan: ExecutionPlan, prefix: string): ExecutionPlan {
  const idMap = new Map(
    plan.subtasks.map((subtask) => [subtask.id, `${prefix}-${subtask.id}`]),
  );
  return {
    ...plan,
    subtasks: plan.subtasks.map((subtask) => ({
      ...subtask,
      id: idMap.get(subtask.id) ?? `${prefix}-${subtask.id}`,
      dependsOn: subtask.dependsOn.map((dep) => idMap.get(dep) ?? dep),
    })),
  };
}

export class PlanExecutionService {
  private readonly runner: RunnerPort;
  private readonly sessions: SessionRepository;
  private readonly staging?: SessionStagingPort;
  private readonly router?: RouterPort;
  private readonly planner?: PlannerPort;

  constructor(deps: PlanExecutionServiceDeps) {
    this.runner = deps.runner;
    this.sessions = deps.sessions;
    this.staging = deps.staging;
    this.router = deps.router;
    this.planner = deps.planner;
  }

  private buildRunnerCallbacks(ctx: StrategyContext): RunnerCallbacks {
    return {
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
        this.sessions.completeSubtask(ctx.sessionId, task.id, result, ctx.turnId);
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
    };
  }

  private async buildRepairPlan(
    ctx: StrategyContext,
    targetRepoPath: string,
    verificationSummary: string,
    attempt: number,
  ): Promise<{ plan: ExecutionPlan; usage: Array<TokenUsage | undefined> } | null> {
    if (!this.router) return null;

    const repairGoal = `Automated verification failed after implementing "${ctx.input.userGoal}". Fix the failing checks directly in this repository:\n\n${verificationSummary}`;
    const repairDecision = await this.router.classify(
      repairGoal,
      ctx.input.routerId,
      ctx.signal,
      (entry) => {
        void ctx.emit("task:progress", {
          taskId: "stage:route",
          entry,
        });
      },
    );

    const usage: Array<TokenUsage | undefined> = [repairDecision.usage];

    if (repairDecision.strategy === "full-dag" && this.planner) {
      const planned = await this.planner.createPlan({
        userGoal: repairGoal,
        repoPath: targetRepoPath,
        orchestratorId: ctx.input.plannerId,
        complexity: repairDecision.complexity,
        signal: ctx.signal,
        onProgress: (entry) => {
          void ctx.emit("task:progress", {
            taskId: "stage:plan",
            entry,
          });
        },
      });
      usage.push(planned.usage);
      return {
        plan: prefixPlanSubtasks(planned, `repair-${attempt}`),
        usage,
      };
    }

    const fallbackWorker =
      repairDecision.recommendedWorker ||
      (await selectNativeCodeWorker())?.id ||
      "";
    if (!fallbackWorker) return null;

    const singleRepairPlan: ExecutionPlan = {
      goalSummary: `Repair verification failures (pass ${attempt})`,
      subtasks: [
        {
          id: `repair-${attempt}-fix`,
          title: `Repair failing checks (pass ${attempt})`,
          kind: "implement",
          mode: "write",
          instruction: repairGoal,
          targetFiles: repairDecision.targetFiles,
          dependsOn: [],
          recommendedWorker: fallbackWorker,
          complexity: repairDecision.complexity ?? "medium",
        },
      ],
    };

    return { plan: singleRepairPlan, usage };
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
      const callbacks = this.buildRunnerCallbacks(ctx);

      const execution = await this.runner.runPlan(plan, targetRepoPath, {
        isolateWithoutGit,
        signal: ctx.signal,
        callbacks,
      });

      ensureNotAborted(ctx.signal);

      const mergedResults: Record<string, WorkerTaskOutput> = {
        ...execution.results,
      };
      const extraUsages: Array<TokenUsage | undefined> = [];
      let overallSuccess = execution.success;
      const hadWriteTasks = plan.subtasks.some((t) => t.mode === "write");

      if (overallSuccess && hadWriteTasks && this.router && !ctx.signal?.aborted) {
        let verifyResult = await runVerificationSuite(
          targetRepoPath,
          ctx.signal,
        );

        for (
          let attempt = 1;
          verifyResult &&
          !verifyResult.passed &&
          attempt <= MAX_REPAIR_ITERATIONS &&
          !ctx.signal?.aborted;
          attempt += 1
        ) {
          const repair = await this.buildRepairPlan(
            ctx,
            targetRepoPath,
            verifyResult.summary,
            attempt,
          );
          if (!repair) break;

          extraUsages.push(...repair.usage);
          const repairExec = await this.runner.runPlan(
            repair.plan,
            targetRepoPath,
            {
              isolateWithoutGit,
              signal: ctx.signal,
              callbacks,
            },
          );
          Object.assign(mergedResults, repairExec.results);

          if (ctx.signal?.aborted) {
            throw new Error("Execution aborted by client.");
          }

          verifyResult = await runVerificationSuite(targetRepoPath, ctx.signal);
          overallSuccess = repairExec.success && (verifyResult?.passed ?? true);
        }
      }

      let pendingApproval: SessionApprovalInfo | null = null;
      if (staging && overallSuccess) {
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
        ...extraUsages,
        ...Object.values(mergedResults).map((r) => r.usage),
      ]);
      const donePayload: DoneEvent = {
        sessionId: ctx.sessionId,
        strategy,
        success: overallSuccess,
        ...(pendingApproval
          ? {
              awaitingApproval: true,
              changedFiles: pendingApproval.changedFiles,
            }
          : {}),
        results: mergedResults,
        durationMs,
        usage: totalUsage,
      };

      const finalStatus = !overallSuccess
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
