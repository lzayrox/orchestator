import type {
  DoneEvent,
  ExecutionPlan,
  PlanEvent,
  SessionApprovalInfo,
  Subtask,
  TokenUsage,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import { ensureNotAborted } from "../../../../utils/abort";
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

const MAX_REPAIR_DEPTH = 2;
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

interface ExecutionTreeParams {
  parentNodeId: string;
  depth: number;
  repairDepth: number;
  strategy: "single-worker" | "full-dag";
  plan: ExecutionPlan;
  targetRepoPath: string;
  isolateWithoutGit?: boolean;
  allowCommands: boolean;
  emitPlanNode: boolean;
  planMeta?: {
    group?: string;
    model?: string;
    durationMs?: number;
    usage?: TokenUsage;
  };
}

interface ExecutionTreeOutcome {
  success: boolean;
  results: Record<string, WorkerTaskOutput>;
  usages: Array<TokenUsage | undefined>;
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

  private buildRunnerCallbacks(
    ctx: StrategyContext,
    parentNodeId: string,
    depth: number,
  ): RunnerCallbacks {
    const nodeIdByTaskId = new Map<string, string>();
    const nodeStartByTaskId = new Map<string, () => number>();

    return {
      onTaskStart: (task: Subtask, _workerId: string, meta) => {
        const nodeId = `${parentNodeId}:task:${task.id}`;
        nodeIdByTaskId.set(task.id, nodeId);
        const kind = task.kind === "synthesis" ? "synthesis" : "subtask";
        const startPromise = ctx.nodes.startNode({
          id: nodeId,
          parentNodeId,
          kind,
          depth,
          title: task.title,
          subtitle: task.id,
          group: meta.group,
          model: meta.model,
          dependsOn: task.dependsOn,
          targetFiles: task.targetFiles,
          input: {
            taskId: task.id,
            instruction: task.instruction,
            targetFiles: task.targetFiles,
            dependsOn: task.dependsOn,
            recommendedWorker: task.recommendedWorker,
            complexity: task.complexity,
          },
        });
        void startPromise.then((handle) => {
          nodeStartByTaskId.set(task.id, handle.elapsedMs);
        });
      },
      onTaskProgress: (taskId, entry) => {
        const nodeId =
          nodeIdByTaskId.get(taskId) ?? `${parentNodeId}:task:${taskId}`;
        ctx.nodes.appendLog(nodeId, entry);
      },
      onTaskComplete: (task: Subtask, result: WorkerTaskOutput) => {
        const nodeId =
          nodeIdByTaskId.get(task.id) ?? `${parentNodeId}:task:${task.id}`;
        const elapsed = nodeStartByTaskId.get(task.id)?.();
        void ctx.nodes.completeNode(nodeId, {
          status: result.success ? "completed" : "failed",
          durationMs: result.durationMs ?? elapsed ?? 0,
          group: result.group,
          model: result.model,
          usage: result.usage,
          output: {
            success: result.success,
            summary: result.summary,
          },
          error: result.error ?? null,
        });
      },
      onTaskSkipped: (task, _workerId, meta, failedDependencies, result) => {
        const nodeId = `${parentNodeId}:task:${task.id}`;
        const reason = result.error ?? "DEPENDENCY_FAILED";
        void ctx.nodes
          .startNode({
            id: nodeId,
            parentNodeId,
            kind: task.kind === "synthesis" ? "synthesis" : "subtask",
            depth,
            title: task.title,
            subtitle: task.id,
            group: meta.group,
            model: meta.model,
            status: "skipped",
            dependsOn: task.dependsOn,
            targetFiles: task.targetFiles,
            input: {
              taskId: task.id,
              failedDependencies,
            },
          })
          .then(() =>
            ctx.nodes.completeNode(nodeId, {
              status: "skipped",
              durationMs: 0,
              group: meta.group,
              model: meta.model,
              output: {
                success: false,
                summary: result.summary,
                failedDependencies,
              },
              error: reason,
            }),
          );
      },
    };
  }

  private async runTrackedVerification(
    ctx: StrategyContext,
    parentNodeId: string,
    depth: number,
    targetRepoPath: string,
    pass: number,
  ): Promise<{
    verifyResult: VerificationSuiteResult | null;
    taskId: string;
    output: WorkerTaskOutput;
  }> {
    const taskId = `verify-pass-${pass}`;
    const verifyNode = await ctx.nodes.startNode({
      id: `${parentNodeId}:${taskId}`,
      parentNodeId,
      kind: "verify",
      depth,
      title: `Verify project checks (pass ${pass})`,
      subtitle: taskId,
      group: "system",
      model: "verify-suite",
      input: { repoPath: targetRepoPath, pass },
    });

    const verifyResult = this.verification
      ? await this.verification.runVerificationSuite(
          targetRepoPath,
          ctx.signal,
          (entry) => {
            ctx.nodes.appendLog(verifyNode.id, entry);
          },
        )
      : null;

    const durationMs = verifyNode.elapsedMs();
    if (!verifyResult) {
      const skippedOutput: WorkerTaskOutput = {
        success: true,
        summary: "No verification checks detected for this repository.",
        group: "system",
        model: "verify-suite",
        durationMs,
      };
      await ctx.nodes.completeNode(verifyNode.id, {
        status: "completed",
        durationMs,
        group: "system",
        model: "verify-suite",
        output: skippedOutput,
      });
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

    await ctx.nodes.completeNode(verifyNode.id, {
      status: verifyResult.passed ? "completed" : "failed",
      durationMs,
      group: "system",
      model: "verify-suite",
      output,
      error: verifyResult.passed ? null : "VERIFICATION_FAILED",
    });

    return { verifyResult, taskId, output };
  }

  private async executeRepairChildNode(
    ctx: StrategyContext,
    parentNodeId: string,
    depth: number,
    repairDepth: number,
    targetRepoPath: string,
    isolateWithoutGit: boolean | undefined,
    verificationSummary: string,
  ): Promise<ExecutionTreeOutcome | null> {
    if (!this.router) {
      return null;
    }

    const repairNode = await ctx.nodes.startNode({
      id: `${parentNodeId}:repair-${repairDepth}`,
      parentNodeId,
      kind: "repair",
      depth,
      title: `Repair pass ${repairDepth}`,
      subtitle: `depth-${repairDepth}`,
      input: { attempt: repairDepth },
    });

    const retryNote =
      repairDepth > 1
        ? " The previous repair attempt did not resolve the failing checks; escalate complexity if a stronger native worker is needed."
        : "";
    const repairGoal = `Automated verification failed after implementing "${ctx.input.userGoal}".${retryNote} Fix the failing checks directly in this repository:\n\n${verificationSummary}`;

    try {
      const routeNode = await ctx.nodes.startNode({
        id: `${repairNode.id}:route`,
        parentNodeId: repairNode.id,
        kind: "route",
        depth: depth + 1,
        title: `Route · repair (pass ${repairDepth})`,
        input: { userGoal: repairGoal },
      });

      const repairDecision = await this.router.classify(
        repairGoal,
        ctx.input.routerId,
        ctx.signal,
        (entry) => {
          ctx.nodes.appendLog(routeNode.id, entry);
        },
      );

      await ctx.nodes.completeNode(routeNode.id, {
        status: "completed",
        durationMs: routeNode.elapsedMs(),
        group: repairDecision.group,
        model: repairDecision.model,
        usage: repairDecision.usage,
        output: repairDecision,
      });

      const usages: Array<TokenUsage | undefined> = [repairDecision.usage];
      let repairPlan: ExecutionPlan;
      let repairStrategy: "single-worker" | "full-dag" = "single-worker";
      let planMeta:
        | {
            group?: string;
            model?: string;
            durationMs?: number;
            usage?: TokenUsage;
          }
        | undefined;

      if (repairDecision.strategy === "full-dag" && this.planner) {
        repairStrategy = "full-dag";
        const planNode = await ctx.nodes.startNode({
          id: `${repairNode.id}:plan`,
          parentNodeId: repairNode.id,
          kind: "plan",
          depth: depth + 1,
          title: `Plan · repair (pass ${repairDepth})`,
          input: { userGoal: repairGoal, repoPath: targetRepoPath },
        });
        const planned = await this.planner.createPlan({
          userGoal: repairGoal,
          repoPath: targetRepoPath,
          orchestratorId: ctx.input.plannerId,
          complexity: repairDecision.complexity,
          signal: ctx.signal,
          onProgress: (entry) => {
            ctx.nodes.appendLog(planNode.id, entry);
          },
        });
        await ctx.nodes.completeNode(planNode.id, {
          status: "completed",
          durationMs: planNode.elapsedMs(),
          group: planned.group,
          model: planned.model,
          usage: planned.usage,
          output: planned,
        });
        usages.push(planned.usage);
        repairPlan = planned;
      } else {
        const fallbackWorker =
          repairDecision.recommendedWorker ||
          (await this.verification?.selectNativeCodeWorker())?.id ||
          "";
        if (!fallbackWorker) {
          await ctx.nodes.completeNode(repairNode.id, {
            status: "failed",
            durationMs: repairNode.elapsedMs(),
            error: "No worker available for repair.",
          });
          return null;
        }
        repairPlan = {
          goalSummary: `Repair verification failures (pass ${repairDepth})`,
          subtasks: [
            {
              id: `repair-${repairDepth}-fix`,
              title: `Repair failing checks (pass ${repairDepth})`,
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
        planMeta = {
          group: repairDecision.group,
          model: repairDecision.model,
          durationMs: 0,
        };
      }

      const childOutcome = await this.executeExecutionTree(ctx, {
        parentNodeId: repairNode.id,
        depth: depth + 1,
        repairDepth,
        strategy: repairStrategy,
        plan: repairPlan,
        targetRepoPath,
        isolateWithoutGit,
        allowCommands: true,
        emitPlanNode: repairStrategy === "single-worker",
        planMeta,
      });

      await ctx.nodes.completeNode(repairNode.id, {
        status: childOutcome.success ? "completed" : "failed",
        durationMs: repairNode.elapsedMs(),
        output: { success: childOutcome.success },
        error: childOutcome.success ? null : "REPAIR_FAILED",
      });

      return {
        success: childOutcome.success,
        results: childOutcome.results,
        usages: [...usages, ...childOutcome.usages],
      };
    } catch (err) {
      await ctx.nodes.completeNode(repairNode.id, {
        status: "failed",
        durationMs: repairNode.elapsedMs(),
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  private async executeExecutionTree(
    ctx: StrategyContext,
    params: ExecutionTreeParams,
  ): Promise<ExecutionTreeOutcome> {
    if (params.emitPlanNode) {
      const count = params.plan.subtasks.length;
      const planNode = await ctx.nodes.startNode({
        id: `${params.parentNodeId}:plan`,
        parentNodeId: params.parentNodeId,
        kind: "plan",
        depth: params.depth,
        title: `Plan · ${count} ${count === 1 ? "subtask" : "subtasks"}`,
        subtitle: params.plan.goalSummary,
        group: params.planMeta?.group ?? null,
        model: params.planMeta?.model ?? null,
        input: {
          userGoal: ctx.input.userGoal,
          repoPath: params.targetRepoPath,
        },
      });
      await ctx.nodes.completeNode(planNode.id, {
        status: "completed",
        durationMs: params.planMeta?.durationMs ?? 0,
        group: params.planMeta?.group ?? null,
        model: params.planMeta?.model ?? null,
        usage: params.planMeta?.usage ?? null,
        output: {
          goalSummary: params.plan.goalSummary,
          subtasks: params.plan.subtasks.map((s) => ({
            id: s.id,
            title: s.title,
            recommendedWorker: s.recommendedWorker,
            dependsOn: s.dependsOn,
            complexity: s.complexity,
          })),
        },
      });
    }

    const callbacks = this.buildRunnerCallbacks(
      ctx,
      params.parentNodeId,
      params.depth,
    );
    const execution = await this.runner.runPlan(
      params.plan,
      params.targetRepoPath,
      {
        isolateWithoutGit: params.isolateWithoutGit,
        signal: ctx.signal,
        callbacks,
        allowCommands: params.allowCommands,
      },
    );

    ensureNotAborted(ctx.signal);

    const mergedResults: Record<string, WorkerTaskOutput> = {};
    for (const [taskId, output] of Object.entries(execution.results)) {
      const key =
        params.repairDepth > 0 ? `repair-${params.repairDepth}:${taskId}` : taskId;
      mergedResults[key] = output;
    }

    const usages: Array<TokenUsage | undefined> = [];
    let overallSuccess = execution.success;
    const hadWriteTasks = params.plan.subtasks.some((t) => t.mode === "write");

    if (overallSuccess && hadWriteTasks && !ctx.signal?.aborted) {
      const verifyPass = params.repairDepth + 1;
      const verified = await this.runTrackedVerification(
        ctx,
        params.parentNodeId,
        params.depth,
        params.targetRepoPath,
        verifyPass,
      );
      mergedResults[verified.taskId] = verified.output;

      if (verified.verifyResult && !verified.verifyResult.passed) {
        if (params.repairDepth < MAX_REPAIR_DEPTH && this.router) {
          const repairOutcome = await this.executeRepairChildNode(
            ctx,
            params.parentNodeId,
            params.depth,
            params.repairDepth + 1,
            params.targetRepoPath,
            params.isolateWithoutGit,
            verified.verifyResult.summary,
          );
          if (repairOutcome) {
            Object.assign(mergedResults, repairOutcome.results);
            usages.push(...repairOutcome.usages);
            overallSuccess = repairOutcome.success;
          } else {
            overallSuccess = false;
          }
        } else {
          overallSuccess = false;
        }
      }
    }

    return {
      success: overallSuccess,
      results: mergedResults,
      usages,
    };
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
    options?: { skipPlanNode?: boolean },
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

      const treeOutcome = await this.executeExecutionTree(ctx, {
        parentNodeId: ctx.parentNodeId,
        depth: ctx.depth,
        repairDepth: 0,
        strategy,
        plan: visiblePlan,
        targetRepoPath,
        isolateWithoutGit,
        allowCommands: strategy === "single-worker",
        emitPlanNode: !options?.skipPlanNode,
        planMeta: {
          group: visiblePlan.group,
          model: visiblePlan.model,
          durationMs: visiblePlan.durationMs,
          usage: visiblePlan.usage,
        },
      });

      const mergedResults: Record<string, WorkerTaskOutput> = {
        ...treeOutcome.results,
      };
      const overallSuccess = treeOutcome.success;

      if (overallSuccess && !ctx.signal?.aborted) {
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
          const synthCallbacks = this.buildRunnerCallbacks(
            ctx,
            ctx.parentNodeId,
            ctx.depth,
          );
          const synthExec = await this.runner.runPlan(
            synthesisPlan,
            targetRepoPath,
            {
              isolateWithoutGit,
              signal: ctx.signal,
              callbacks: synthCallbacks,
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
        ...treeOutcome.usages,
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
