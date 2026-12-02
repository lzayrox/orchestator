import {
  formatProgressLogEntry,
  type DoneEvent,
  type ExecutionPlan,
  type PlanEvent,
  type RouteEvent,
  type SessionApprovalInfo,
  type Subtask,
  type TokenUsage,
  type WorkerTaskOutput,
} from "@orchestrator/shared";
import { ensureNotAborted } from "../../../../utils/abort";
import { startTimer } from "../../../../utils/timer";
import { sumTokenUsage } from "../../../../utils/token-usage";
import type { SessionRepository } from "../../../sessions/domain/session.repository";
import type {
  PlannerPort,
  RouterPort,
  RunnerCallbacks,
  RunnerPort,
  SessionStagingHandle,
  SessionStagingPort,
  StrategyContext,
  VerificationPort,
  VerificationSuiteResult,
} from "../orchestrator.ports";

const MAX_REPAIR_ITERATIONS = 2;
const MAX_SYNTHESIS_CONTEXT_PER_TASK = 3_000;

export interface PlanExecutionServiceDeps {
  runner: RunnerPort;
  sessions: SessionRepository;
  staging?: SessionStagingPort;
  router?: RouterPort;
  planner?: PlannerPort;
  verification?: VerificationPort;
  selectSynthesisWorker?: (
    complexity?: "low" | "medium" | "high",
  ) => Promise<string | null>;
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

function formatUpstreamContext(
  results: Record<string, WorkerTaskOutput>,
): string {
  const blocks: string[] = [];
  for (const [taskId, output] of Object.entries(results)) {
    const status = output.success ? "PASSED" : "FAILED";
    const summary = (output.summary || output.error || "").trim();
    const clipped =
      summary.length > MAX_SYNTHESIS_CONTEXT_PER_TASK
        ? `${summary.slice(0, MAX_SYNTHESIS_CONTEXT_PER_TASK)}\n... (truncated)`
        : summary;
    blocks.push(`### [${taskId}] (${status})\n${clipped}`);
  }
  return blocks.join("\n\n");
}

export class PlanExecutionService {
  private readonly runner: RunnerPort;
  private readonly sessions: SessionRepository;
  private readonly staging?: SessionStagingPort;
  private readonly router?: RouterPort;
  private readonly planner?: PlannerPort;
  private readonly verification?: VerificationPort;
  private readonly selectSynthesisWorker: (
    complexity?: "low" | "medium" | "high",
  ) => Promise<string | null>;

  constructor(deps: PlanExecutionServiceDeps) {
    this.runner = deps.runner;
    this.sessions = deps.sessions;
    this.staging = deps.staging;
    this.router = deps.router;
    this.planner = deps.planner;
    this.verification = deps.verification;
    this.selectSynthesisWorker =
      deps.selectSynthesisWorker ??
      ((complexity) =>
        deps.verification?.selectSynthesisWorkerId(complexity) ??
        Promise.resolve(null));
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

  private async runTrackedVerification(
    ctx: StrategyContext,
    targetRepoPath: string,
    pass: number,
  ): Promise<{
    verifyResult: VerificationSuiteResult | null;
    taskId: string;
    output: WorkerTaskOutput | null;
  }> {
    const taskId = `verify-pass-${pass}`;
    const title = `Verify project checks (pass ${pass})`;
    const clock = startTimer();

    this.sessions.startSubtask(
      ctx.sessionId,
      taskId,
      title,
      "system:verify",
      ctx.turnId,
    );
    await ctx.emit("task:start", {
      taskId,
      title,
      group: "system",
      model: "verify-suite",
    });

    const verifyResult = this.verification
      ? await this.verification.runVerificationSuite(
          targetRepoPath,
          ctx.signal,
          (entry) => {
            this.sessions.appendSubtaskLog(
              ctx.sessionId,
              taskId,
              formatProgressLogEntry(entry),
              ctx.turnId,
            );
            void ctx.emit("task:progress", {
              taskId,
              entry,
            });
          },
        )
      : null;
    const durationMs = clock.elapsedMs();

    if (!verifyResult) {
      const skippedOutput: WorkerTaskOutput = {
        success: true,
        summary: "No verification checks detected for this repository.",
        group: "system",
        model: "verify-suite",
        durationMs,
      };
      this.sessions.completeSubtask(
        ctx.sessionId,
        taskId,
        skippedOutput,
        ctx.turnId,
      );
      await ctx.emit("task:complete", { taskId, result: skippedOutput });
      return { verifyResult: null, taskId, output: skippedOutput };
    }

    const output: WorkerTaskOutput = {
      success: verifyResult.passed,
      summary: verifyResult.summary,
      group: "system",
      model: "verify-suite",
      durationMs,
      ...(verifyResult.passed ? {} : { error: "VERIFICATION_FAILED" }),
    };
    this.sessions.completeSubtask(ctx.sessionId, taskId, output, ctx.turnId);
    await ctx.emit("task:complete", { taskId, result: output });
    return { verifyResult, taskId, output };
  }

  private async buildRepairPlan(
    ctx: StrategyContext,
    targetRepoPath: string,
    verificationSummary: string,
    attempt: number,
  ): Promise<{
    plan: ExecutionPlan;
    usage: Array<TokenUsage | undefined>;
    routeTaskId: string;
    routeOutput: WorkerTaskOutput;
  } | null> {
    if (!this.router) return null;

    const routeTaskId = `stage:route:repair-${attempt}`;
    const routeTitle = `Route · repair (pass ${attempt})`;
    const routeClock = startTimer();

    this.sessions.startSubtask(
      ctx.sessionId,
      routeTaskId,
      routeTitle,
      ctx.input.routerId || "router",
      ctx.turnId,
    );

    const retryNote =
      attempt > 1
        ? " The previous repair attempt did not resolve the failing checks; escalate complexity if a stronger native worker is needed."
        : "";
    const repairGoal = `Automated verification failed after implementing "${ctx.input.userGoal}".${retryNote} Fix the failing checks directly in this repository:\n\n${verificationSummary}`;

    const repairDecision = await this.router.classify(
      repairGoal,
      ctx.input.routerId,
      ctx.signal,
      (entry) => {
        this.sessions.appendSubtaskLog(
          ctx.sessionId,
          routeTaskId,
          formatProgressLogEntry(entry),
          ctx.turnId,
        );
        void ctx.emit("task:progress", {
          taskId: routeTaskId,
          entry,
        });
      },
    );

    const routeDurationMs = routeClock.elapsedMs();
    const routeEvent: RouteEvent = {
      id: routeTaskId,
      title: `Route · ${repairDecision.strategy} (repair ${attempt})`,
      ...repairDecision,
      durationMs: routeDurationMs,
    };
    await ctx.emit("route", routeEvent);

    const routeOutput: WorkerTaskOutput = {
      success: true,
      summary: JSON.stringify(routeEvent, null, 2),
      group: repairDecision.group,
      model: repairDecision.model,
      durationMs: routeDurationMs,
      usage: repairDecision.usage,
    };
    this.sessions.completeSubtask(
      ctx.sessionId,
      routeTaskId,
      routeOutput,
      ctx.turnId,
    );

    const usage: Array<TokenUsage | undefined> = [];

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
        routeTaskId,
        routeOutput,
      };
    }

    const fallbackWorker =
      repairDecision.recommendedWorker ||
      (await this.verification?.selectNativeCodeWorker())?.id ||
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

    return { plan: singleRepairPlan, usage, routeTaskId, routeOutput };
  }

  private async resolvePostVerifySynthesisSubtasks(
    ctx: StrategyContext,
    strategy: "single-worker" | "full-dag",
    primaryPlan: ExecutionPlan,
    deferredSynthesis: Subtask[],
    hadWriteTasks: boolean,
  ): Promise<Subtask[]> {
    if (deferredSynthesis.length > 0) {
      return deferredSynthesis;
    }

    if (
      !hadWriteTasks ||
      strategy !== "full-dag" ||
      primaryPlan.subtasks.length < 2
    ) {
      return [];
    }

    const complexity = ctx.decision.complexity ?? "medium";
    const workerId = await this.selectSynthesisWorker(complexity);
    if (!workerId) {
      return [];
    }

    const outputLanguage = ctx.decision.language ?? "en";
    return [
      {
        id: "synthesis-final",
        title: "Consolidate implementation & verification report",
        kind: "synthesis",
        mode: "read-only",
        instruction: `[Output Language: ${outputLanguage}]\n\nConsolidate the completed implementation subtasks, automated verification results, and any repair passes for the user goal: "${ctx.input.userGoal}".`,
        targetFiles: [],
        dependsOn: [],
        recommendedWorker: workerId,
        complexity,
      },
    ];
  }

  async execute(
    ctx: StrategyContext,
    strategy: "single-worker" | "full-dag",
    plan: PlanEvent,
  ): Promise<void> {
    const hadWriteTasks = plan.subtasks.some((t) => t.mode === "write");
    const deferredSynthesis = hadWriteTasks
      ? plan.subtasks.filter((t) => t.kind === "synthesis")
      : [];
    const outputLanguage = ctx.decision.language ?? "en";
    const visiblePlan: PlanEvent = {
      ...plan,
      subtasks: (deferredSynthesis.length > 0
        ? plan.subtasks.filter((t) => t.kind !== "synthesis")
        : plan.subtasks
      ).map((subtask) =>
        subtask.kind === "synthesis"
          ? {
              ...subtask,
              instruction: `[Output Language: ${outputLanguage}]\n\n${subtask.instruction}`,
            }
          : subtask,
      ),
    };

    this.sessions.setPlan(ctx.sessionId, visiblePlan, ctx.turnId);
    await ctx.emit("plan", visiblePlan);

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

      const execution = await this.runner.runPlan(visiblePlan, targetRepoPath, {
        isolateWithoutGit,
        signal: ctx.signal,
        callbacks,
        allowCommands: strategy === "single-worker",
      });

      ensureNotAborted(ctx.signal);

      const mergedResults: Record<string, WorkerTaskOutput> = {
        ...execution.results,
      };
      const extraUsages: Array<TokenUsage | undefined> = [];
      let overallSuccess = execution.success;

      if (overallSuccess && hadWriteTasks && !ctx.signal?.aborted) {
        const firstVerify = await this.runTrackedVerification(
          ctx,
          targetRepoPath,
          1,
        );
        if (firstVerify.output) {
          mergedResults[firstVerify.taskId] = firstVerify.output;
        }

        let verifyResult = firstVerify.verifyResult;
        if (verifyResult && !verifyResult.passed && this.router) {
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

            mergedResults[repair.routeTaskId] = repair.routeOutput;
            extraUsages.push(...repair.usage);

            const repairExec = await this.runner.runPlan(
              repair.plan,
              targetRepoPath,
              {
                isolateWithoutGit,
                signal: ctx.signal,
                callbacks,
                allowCommands: true,
              },
            );
            Object.assign(mergedResults, repairExec.results);

            ensureNotAborted(ctx.signal);

            const reVerify = await this.runTrackedVerification(
              ctx,
              targetRepoPath,
              attempt + 1,
            );
            if (reVerify.output) {
              mergedResults[reVerify.taskId] = reVerify.output;
            }
            verifyResult = reVerify.verifyResult;
            overallSuccess = repairExec.success && (verifyResult?.passed ?? true);
          }
        } else if (verifyResult) {
          overallSuccess = verifyResult.passed;
        }
      }

      if (execution.success && !ctx.signal?.aborted) {
        const postVerifySynthesis =
          await this.resolvePostVerifySynthesisSubtasks(
            ctx,
            strategy,
            visiblePlan,
            deferredSynthesis,
            hadWriteTasks,
          );
        if (postVerifySynthesis.length > 0 && !ctx.signal?.aborted) {
          const upstreamBlock = formatUpstreamContext(mergedResults);
          const synthesisPlan: ExecutionPlan = {
            goalSummary: visiblePlan.goalSummary,
            subtasks: postVerifySynthesis.map((subtask) => ({
              ...subtask,
              dependsOn: [],
              instruction: `${subtask.instruction}\n\n[Completed Subtask & Verification Results]\n${upstreamBlock}`,
            })),
          };
          const synthExec = await this.runner.runPlan(
            synthesisPlan,
            targetRepoPath,
            {
              isolateWithoutGit,
              signal: ctx.signal,
              callbacks,
            },
          );
          Object.assign(mergedResults, synthExec.results);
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
