import pLimit, { type LimitFunction } from "p-limit";
import type {
  ExecutionPlan,
  Subtask,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import type { WorkerAgent } from "../../providers/domain/types";
import type {
  PlanExecutionResult,
  RunnerCallbacks,
  WorkerMeta,
  WorkspaceOptions,
} from "../../orchestrator/application/orchestrator.ports";
import { startTimer } from "../../../utils/timer";
import type {
  FilePreloaderPort,
  NativeCodeWorkerSelector,
  RepoGraphContextPort,
  TaskWorkspace,
  WorkerRegistryPort,
  WorkspaceManagerPort,
} from "./worker.ports";

export type { PlanExecutionResult, RunnerCallbacks, WorkerMeta };

export interface DagRunnerDeps {
  registry: WorkerRegistryPort;
  workspaceManager: WorkspaceManagerPort;
  selectNativeCodeWorker: NativeCodeWorkerSelector;
  repoGraph?: RepoGraphContextPort;
  preloadFiles?: FilePreloaderPort;
}

const TIMEOUT_BY_COMPLEXITY = {
  low: 120_000,
  medium: 180_000,
  high: 300_000,
} as const;

export class DagRunner {
  private readonly limiters = new Map<string, LimitFunction>();
  private mergeQueue: Promise<void> = Promise.resolve();
  private readonly registry: WorkerRegistryPort;
  private readonly workspaceManager: WorkspaceManagerPort;
  private readonly selectNativeCodeWorker: NativeCodeWorkerSelector;
  private readonly repoGraph?: RepoGraphContextPort;
  private readonly preloadFiles?: FilePreloaderPort;

  constructor(deps: DagRunnerDeps) {
    this.registry = deps.registry;
    this.workspaceManager = deps.workspaceManager;
    this.selectNativeCodeWorker = deps.selectNativeCodeWorker;
    this.repoGraph = deps.repoGraph;
    this.preloadFiles = deps.preloadFiles;
  }

  private getLimiter(provider: WorkerAgent): LimitFunction {
    const existing = this.limiters.get(provider.id);
    if (existing) return existing;
    const limiter = pLimit(provider.capabilities.maxConcurrency || 1);
    this.limiters.set(provider.id, limiter);
    return limiter;
  }

  private enqueueMerge(fn: () => Promise<void>): Promise<void> {
    const next = this.mergeQueue.then(fn);
    this.mergeQueue = next.catch(() => {});
    return next;
  }

  private resolveWorker(preferredId: string): WorkerAgent {
    const direct = this.registry.get(preferredId);
    if (direct && direct.capabilities.canWork && "executeTask" in direct) {
      return direct as WorkerAgent;
    }

    const fallback = this.registry.getWorkers()[0];
    if (!fallback) {
      throw new Error("No WorkerAgent available in registry.");
    }
    return fallback;
  }

  async runPlan(
    plan: ExecutionPlan,
    repoPath: string,
    options?: WorkspaceOptions & {
      callbacks?: RunnerCallbacks;
      signal?: AbortSignal;
      allowCommands?: boolean;
    },
  ): Promise<PlanExecutionResult> {
    const timer = startTimer();
    const signal = options?.signal;
    const pending = new Map<string, Subtask>(
      plan.subtasks.map((t) => [t.id, t]),
    );
    const completed = new Set<string>();
    const failed = new Set<string>();
    const results: Record<string, WorkerTaskOutput> = {};
    const tasksById = new Map<string, Subtask>(
      plan.subtasks.map((t) => [t.id, t]),
    );
    const needsRepoGraph = plan.subtasks.some(
      (t) => t.targetFiles.length > 0 || t.kind === "synthesis",
    );
    const repoGraph =
      needsRepoGraph && this.repoGraph
        ? await this.repoGraph.build(repoPath).catch(() => null)
        : null;

    const skipTask = (
      id: string,
      task: Subtask,
      failedDeps: string[],
      reason: string,
      summary: string,
    ) => {
      pending.delete(id);
      failed.add(id);
      const plannedWorker = this.registry.get(task.recommendedWorker);
      const meta: WorkerMeta = {
        group: plannedWorker?.group ?? "unknown",
        model: plannedWorker?.model ?? task.recommendedWorker,
      };
      const skippedResult: WorkerTaskOutput = {
        success: false,
        summary,
        group: meta.group,
        model: meta.model,
        durationMs: 0,
        error: reason,
      };
      results[id] = skippedResult;
      options?.callbacks?.onTaskSkipped?.(
        task,
        plannedWorker?.id ?? task.recommendedWorker,
        meta,
        failedDeps,
        skippedResult,
      );
    };

    const executeSingle = async (task: Subtask): Promise<void> => {
      const worker = this.resolveWorker(task.recommendedWorker);
      const limit = this.getLimiter(worker);

      await limit(async () => {
        if (signal?.aborted) {
          const abortedOutput: WorkerTaskOutput = {
            success: false,
            summary: "Subtask aborted before start.",
            group: worker.group,
            model: worker.model,
            durationMs: 0,
            error: "ABORTED",
          };
          results[task.id] = abortedOutput;
          failed.add(task.id);
          options?.callbacks?.onTaskComplete?.(task, abortedOutput);
          return;
        }

        const isReadOnly = task.mode === "read-only";
        let workspace: TaskWorkspace;
        try {
          workspace = await this.workspaceManager.create(
            repoPath,
            task.id,
            isReadOnly ? { ...options, preferredStrategy: "direct" } : options,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const failedOutput: WorkerTaskOutput = {
            success: false,
            summary: `Failed to create workspace: ${message}`,
            group: worker.group,
            model: worker.model,
            durationMs: 0,
            error: message,
          };
          results[task.id] = failedOutput;
          failed.add(task.id);
          options?.callbacks?.onTaskComplete?.(task, failedOutput);
          return;
        }

        options?.callbacks?.onTaskStart?.(task, worker.id, {
          group: worker.group,
          model: worker.model,
        });

        let preserveWorkspace = false;

        try {
          const graphTargets =
            task.kind === "synthesis" && task.targetFiles.length === 0
              ? task.dependsOn.flatMap(
                  (depId) => tasksById.get(depId)?.targetFiles ?? [],
                )
              : task.targetFiles;
          const graphContext = repoGraph
            ? repoGraph.formatNeighborhood(graphTargets)
            : "";

          const depContext = task.dependsOn
            .map((depId) =>
              results[depId]
                ? `[Completed Dependency: ${depId}]\n${results[depId].summary}`
                : "",
            )
            .filter(Boolean)
            .join("\n\n");

          const depContractPaths =
            task.kind === "implement" && task.dependsOn.length > 0
              ? [
                  ...new Set(
                    task.dependsOn.flatMap((depId) =>
                      (tasksById.get(depId)?.targetFiles ?? []).filter(
                        (file) =>
                          !/\.(test|spec)\.[^.]+$/i.test(file) &&
                          !task.targetFiles.includes(file),
                      ),
                    ),
                  ),
                ]
              : [];

          const depContracts =
            depContractPaths.length > 0 && this.preloadFiles
              ? await this.preloadFiles(workspace.path, depContractPaths)
              : null;

          const depContractsBlock =
            depContracts && depContracts.preloadedFiles.length > 0
              ? `[Dependency Contract Files — use these exact paths, interfaces, and exports]\n\n${depContracts.block}`
              : "";

          const systemContext =
            [graphContext, depContext, depContractsBlock]
              .filter(Boolean)
              .join("\n\n") || undefined;

          let activeWorker = worker;
          let output = await activeWorker.executeTask(
            {
              taskId: task.id,
              instruction: task.instruction,
              targetFiles: task.targetFiles,
              mode: task.mode,
              taskKind: task.kind,
              allowCommands: options?.allowCommands,
              maxToolSteps:
                task.kind === "synthesis"
                  ? 2
                  : task.kind === "audit"
                    ? 5
                    : undefined,
              worktreePath: workspace.path,
              systemContext,
              timeoutMs: TIMEOUT_BY_COMPLEXITY[task.complexity],
            },
            (entry) => options?.callbacks?.onTaskProgress?.(task.id, entry),
            signal,
          );

          const looksLikeUnappliedWrite =
            output.summary.includes("```") ||
            /\b(tool budget|changes to make|should be updated|needs to be updated|exhaustive|not applied)\b/i.test(
              output.summary,
            );

          if (
            output.success &&
            !signal?.aborted &&
            !isReadOnly &&
            task.kind === "implement" &&
            looksLikeUnappliedWrite &&
            workspace.hasChanges &&
            !(await workspace.hasChanges())
          ) {
            options?.callbacks?.onTaskProgress?.(task.id, {
              type: "warn",
              text: "No file edits detected on disk. Retrying with strict write enforcement...",
            });

            if (!activeWorker.capabilities.editsFilesNatively) {
              const nativeFallback = await this.selectNativeCodeWorker(
                activeWorker.id,
              );
              if (nativeFallback) {
                activeWorker = nativeFallback;
                options?.callbacks?.onTaskProgress?.(task.id, {
                  type: "info",
                  text: `Escalated empty write task to ${activeWorker.id}`,
                });
              }
            }

            const retryInstruction = `${task.instruction}\n\nCRITICAL CORRECTION: Your previous attempt wrote 0 files to disk and only returned code as text. You MUST actually create or edit the target files on disk using your file-editing tools. Do NOT ask follow-up questions.`;

            output = await activeWorker.executeTask(
              {
                taskId: task.id,
                instruction: retryInstruction,
                targetFiles: task.targetFiles,
                mode: task.mode,
                taskKind: task.kind,
                worktreePath: workspace.path,
                systemContext,
                timeoutMs: TIMEOUT_BY_COMPLEXITY[task.complexity],
              },
              (entry) => options?.callbacks?.onTaskProgress?.(task.id, entry),
              signal,
            );

            if (
              output.success &&
              !signal?.aborted &&
              !(await workspace.hasChanges())
            ) {
              output = {
                ...output,
                success: false,
                summary:
                  "Write subtask completed without creating or modifying any files on disk.",
                error: "NO_FILES_WRITTEN",
              };
            }
          }

          if (signal?.aborted) {
            const abortedOutput: WorkerTaskOutput = output.success
              ? {
                  ...output,
                  success: false,
                  summary: "Subtask aborted before merging changes.",
                  error: "ABORTED",
                }
              : output;
            results[task.id] = abortedOutput;
            failed.add(task.id);
            options?.callbacks?.onTaskComplete?.(task, abortedOutput);
            return;
          }

          if (output.success && !isReadOnly && workspace.mergeBack) {
            try {
              await this.enqueueMerge(() => workspace.mergeBack!());
            } catch (mergeErr) {
              preserveWorkspace = true;
              throw mergeErr;
            }
          }

          results[task.id] = output;
          if (output.success) {
            completed.add(task.id);
          } else {
            failed.add(task.id);
          }
          options?.callbacks?.onTaskComplete?.(task, output);
        } catch (err) {
          const errorOutput: WorkerTaskOutput = {
            success: false,
            summary: signal?.aborted
              ? "Subtask execution aborted."
              : "Subtask execution crashed.",
            group: worker.group,
            model: worker.model,
            durationMs: 0,
            error: signal?.aborted
              ? "ABORTED"
              : err instanceof Error
                ? err.message
                : String(err),
          };
          results[task.id] = errorOutput;
          failed.add(task.id);
          options?.callbacks?.onTaskComplete?.(task, errorOutput);
        } finally {
          if (!preserveWorkspace) {
            await workspace.cleanup();
          }
        }
      });
    };

    const running = new Map<string, Promise<void>>();

    while (pending.size > 0 || running.size > 0) {
      if (signal?.aborted) {
        for (const [id, task] of [...pending.entries()]) {
          skipTask(id, task, [], "ABORTED", "Skipped because execution was aborted.");
        }
        if (running.size > 0) {
          await Promise.allSettled(running.values());
        }
        break;
      }

      let skippedInPass = true;
      while (skippedInPass) {
        skippedInPass = false;
        for (const [id, task] of pending.entries()) {
          const failedDeps = task.dependsOn.filter((dep) => failed.has(dep));
          if (failedDeps.length === 0) continue;
          skippedInPass = true;
          skipTask(
            id,
            task,
            failedDeps,
            "DEPENDENCY_FAILED",
            "Skipped due to failed upstream dependency.",
          );
        }
      }

      for (const [id, task] of pending.entries()) {
        const depsReady = task.dependsOn.every((dep) => completed.has(dep));
        if (depsReady) {
          pending.delete(id);
          const promise = executeSingle(task).finally(() => {
            running.delete(id);
          });
          running.set(id, promise);
        }
      }

      if (running.size === 0 && pending.size > 0) {
        throw new Error("Deadlock detected in DAG execution.");
      }

      if (running.size > 0) {
        await Promise.race(running.values());
      }
    }

    return {
      success: !signal?.aborted && failed.size === 0,
      results,
      durationMs: timer.elapsedMs(),
    };
  }
}
