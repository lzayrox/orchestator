import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExecutionPlan,
  OrchestrateEventMap,
  OrchestrateEventName,
  OrchestrateEventSink,
  Session,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  SubtaskRun,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import {
  RepoPathValidationError,
  resolveServerBindConfig,
  validateRepoPath,
} from "../config/security";
import { createOrchestratorModule } from "../modules/orchestrator/orchestrator.module";
import { OrchestrateTaskUseCase } from "../modules/orchestrator/application/orchestrate.usecase";
import type { RouterPort, RunnerPort } from "../modules/orchestrator/application/orchestrator.ports";
import { PlanExecutionService } from "../modules/orchestrator/application/strategies/plan-execution.service";
import { SingleWorkerStrategy } from "../modules/orchestrator/application/strategies/single-worker.strategy";
import { CliWorkerAdapter } from "../modules/providers/adapters/cli.adapter";
import { registry } from "../modules/providers/registry";
import type { WorkerAgent } from "../modules/providers/domain/types";
import type { SessionRepository } from "../modules/sessions/domain/session.repository";
import { createWorkerModule } from "../modules/worker/worker.module";

const orchestrateRoutes = createOrchestratorModule().routes;

class StubSessionRepo implements SessionRepository {
  readonly sessions = new Map<string, Session>();

  createSession(id: string, userGoal: string, repoPath: string): void {
    const now = Date.now();
    this.sessions.set(id, {
      id,
      userGoal,
      repoPath,
      strategy: null,
      status: "running",
      plan: null,
      result: null,
      errorMessage: null,
      durationMs: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  setRoute(sessionId: string, strategy: SessionStrategy): void {
    const s = this.sessions.get(sessionId);
    if (s) s.strategy = strategy;
  }

  setPlan(sessionId: string, plan: ExecutionPlan): void {
    const s = this.sessions.get(sessionId);
    if (s) s.plan = plan;
  }

  setApproval(sessionId: string, approval: Session["approval"]): void {
    const s = this.sessions.get(sessionId);
    if (s) s.approval = approval ?? null;
  }

  completeSession(
    sessionId: string,
    result: unknown,
    durationMs: number | null = null,
    status: SessionStatus = "completed",
  ): void {
    const s = this.sessions.get(sessionId);
    if (s) {
      s.status = status;
      s.result = (result as Session["result"]) ?? null;
      s.durationMs = durationMs;
    }
  }

  failSession(sessionId: string, errorMessage: string): void {
    const s = this.sessions.get(sessionId);
    if (s) {
      s.status = "failed";
      s.errorMessage = errorMessage;
    }
  }

  startSubtask(): void {}
  appendSubtaskLog(): void {}
  completeSubtask(): void {}
  skipSubtask(): void {}

  listSessions(): Session[] {
    return [...this.sessions.values()];
  }

  getSession(sessionId: string): SessionDetail | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    return { session, subtasks: [] as SubtaskRun[], turns: [] };
  }

  deleteSession(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }
}

describe("End-to-end AbortSignal cancellation", () => {
  let repoDir: string;

  beforeEach(async () => {
    repoDir = await mkdtemp(join(tmpdir(), "orch-abort-repo-"));
    await writeFile(join(repoDir, "target.txt"), "original\n");
  });

  afterEach(async () => {
    await rm(repoDir, { recursive: true, force: true });
  });

  test("CliWorkerAdapter kills subprocess immediately when AbortSignal fires", async () => {
    const adapter = new CliWorkerAdapter({
      id: "test:cli-abort",
      group: "test",
      model: "cli-abort",
      binary: process.execPath,
      buildArgs: () => [
        "-e",
        'console.error("running-long"); setTimeout(() => console.log("finished"), 10000);',
      ],
      capabilities: {
        canPlan: false,
        canWork: true,
        editsFilesNatively: true,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 1,
        roles: ["code"],
        strengthTier: "fast",
      },
    });

    const controller = new AbortController();
    const chunks: string[] = [];
    const timer = setTimeout(() => controller.abort(), 120);

    try {
      const startedAt = Date.now();
      const output = await adapter.executeTask(
        {
          taskId: "t-abort",
          instruction: "long task",
          targetFiles: [],
          mode: "write",
          worktreePath: repoDir,
          timeoutMs: 10_000,
        },
        (entry) => chunks.push(`[${entry.type.toUpperCase()}]: ${entry.text}\n`),
        controller.signal,
      );
      const elapsed = Date.now() - startedAt;

      expect(output.success).toBe(false);
      expect(output.error).toBe("ABORTED");
      expect(elapsed).toBeLessThan(3_000);
      expect(chunks.join("")).toContain("abort requested, sending SIGTERM");
    } finally {
      clearTimeout(timer);
    }
  });

  test("DagRunner stops downstream tasks and prevents mergeBack after abort", async () => {
    const workerId = "test:dag-abort-worker";
    const executed: string[] = [];
    const skipped: Array<{ taskId: string; reason: string }> = [];
    const controller = new AbortController();

    const worker: WorkerAgent = {
      id: workerId,
      group: "test",
      model: "dag-abort-worker",
      kind: "api",
      capabilities: {
        canPlan: false,
        canWork: true,
        editsFilesNatively: false,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 2,
        roles: ["code"],
        strengthTier: "fast",
      },
      healthCheck: async () => true,
      executeTask: async (input, _onProgress, signal) => {
        executed.push(input.taskId);
        await writeFile(join(input.worktreePath, "target.txt"), "mutated\n");
        controller.abort();
        if (signal?.aborted) {
          return {
            success: false,
            summary: "aborted",
            group: "test",
            model: "dag-abort-worker",
            durationMs: 10,
            error: "ABORTED",
          };
        }
        return {
          success: true,
          summary: "done",
          group: "test",
          model: "dag-abort-worker",
          durationMs: 10,
        };
      },
    };
    registry.register(worker);

    const plan: ExecutionPlan = {
      goalSummary: "Abort mid-DAG",
      subtasks: [
        {
          id: "step-1",
          title: "Step 1",
          kind: "implement",
          mode: "write",
          instruction: "Modify file",
          targetFiles: ["target.txt"],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "step-2",
          title: "Step 2",
          kind: "implement",
          mode: "write",
          instruction: "Should never run",
          targetFiles: [],
          dependsOn: ["step-1"],
          recommendedWorker: workerId,
          complexity: "low",
        },
      ],
    };

    const runner = createWorkerModule().runner;
    const res = await runner.runPlan(plan, repoDir, {
      isolateWithoutGit: true,
      signal: controller.signal,
      callbacks: {
        onTaskSkipped: (task, _workerId, _meta, _deps, result) => {
          skipped.push({ taskId: task.id, reason: result.error ?? "" });
        },
      },
    });

    expect(res.success).toBe(false);
    expect(executed).toEqual(["step-1"]);
    expect(skipped).toEqual([{ taskId: "step-2", reason: "ABORTED" }]);
    expect(await readFile(join(repoDir, "target.txt"), "utf8")).toBe("original\n");
  });

  test("OrchestrateTaskUseCase persists failed aborted state and skips done event", async () => {
    const sessions = new StubSessionRepo();
    const controller = new AbortController();
    const events: string[] = [];

    const router: RouterPort = {
      classify: async () => ({
        strategy: "single-worker",
        category: "question",
        recommendedWorker: "test:any",
        targetFiles: [],
        reasoning: "test",
        group: "test",
        model: "router",
      }),
    };

    const runner: RunnerPort = {
      runPlan: async (_plan, _repoPath, options) => {
        controller.abort();
        expect(options?.signal?.aborted).toBe(true);
        return { success: false, results: {}, durationMs: 5 };
      },
    };

    const planExecutor = new PlanExecutionService({ runner, sessions });
    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [new SingleWorkerStrategy(planExecutor)],
    });

    const emit: OrchestrateEventSink = async <K extends OrchestrateEventName>(
      event: K,
      _data: OrchestrateEventMap[K],
    ) => {
      events.push(event);
    };

    const sessionId = await useCase.execute(
      { userGoal: "Inspect", repoPath: repoDir },
      emit,
      controller.signal,
    );

    expect(events[0]).toBe("session");
    expect(events[events.length - 1]).toBe("error");
    expect(events).not.toContain("done");
    expect(events).toContain("node:start");
    expect(events).toContain("node:complete");
    const saved = sessions.getSession(sessionId);
    expect(saved?.session.status).toBe("failed");
    expect(saved?.session.errorMessage).toBe("Execution aborted by client.");
  });
});

describe("Server bind security and repoPath validation", () => {
  let rootDir: string;
  let outsideDir: string;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "orch-allowed-root-"));
    outsideDir = await mkdtemp(join(tmpdir(), "orch-outside-root-"));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
  });

  test("resolveServerBindConfig defaults to loopback and requires API_TOKEN on non-loopback hosts", () => {
    const defaults = resolveServerBindConfig({});
    expect(defaults.hostname).toBe("127.0.0.1");
    expect(defaults.port).toBe(3001);
    expect(defaults.apiToken).toBeUndefined();

    expect(() => resolveServerBindConfig({ HOST: "0.0.0.0" })).toThrow(
      "without API_TOKEN configured",
    );

    const exposed = resolveServerBindConfig({
      HOST: "0.0.0.0",
      PORT: "4000",
      API_TOKEN: "secret-token",
    });
    expect(exposed).toEqual({
      hostname: "0.0.0.0",
      port: 4000,
      apiToken: "secret-token",
    });
  });

  test("validateRepoPath enforces directory existence, canonical paths, and ALLOWED_REPO_ROOTS", async () => {
    const filePath = join(rootDir, "not-a-dir.txt");
    await writeFile(filePath, "hi");

    await expect(
      validateRepoPath(join(rootDir, "missing-dir"), rootDir),
    ).rejects.toThrow(RepoPathValidationError);

    await expect(validateRepoPath(filePath, rootDir)).rejects.toThrow(
      "must be an existing directory",
    );

    const escapedSymlink = join(rootDir, "escape-link");
    await symlink(outsideDir, escapedSymlink);

    let symlinkErrorCode: string | undefined;
    try {
      await validateRepoPath(escapedSymlink, rootDir);
    } catch (err) {
      if (err instanceof RepoPathValidationError) {
        symlinkErrorCode = err.code;
      }
    }
    expect(symlinkErrorCode).toBe("OUTSIDE_ALLOWED_ROOTS");

    const validCanonical = await validateRepoPath(rootDir, rootDir);
    expect((await stat(validCanonical)).isDirectory()).toBe(true);
  });

  test("orchestrateRoutes rejects non-existent repoPath with HTTP 400", async () => {
    const res = await orchestrateRoutes.request("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userGoal: "Explain",
        repoPath: join(rootDir, "does-not-exist"),
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("does not exist");
  });
});
