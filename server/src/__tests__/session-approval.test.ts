import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  DoneEvent,
  OrchestrateEventMap,
  OrchestrateEventName,
  OrchestrateEventSink,
  SessionDiff,
} from "@orchestrator/shared";
import { OrchestrateTaskUseCase } from "../modules/orchestrator/application/orchestrate.usecase";
import type {
  PlannerPort,
  RouterPort,
} from "../modules/orchestrator/application/orchestrator.ports";
import { FullDagStrategy } from "../modules/orchestrator/application/strategies/full-dag.strategy";
import { PlanExecutionService } from "../modules/orchestrator/application/strategies/plan-execution.service";
import { SingleWorkerStrategy } from "../modules/orchestrator/application/strategies/single-worker.strategy";
import { registry } from "../modules/providers/registry";
import type { WorkerAgent } from "../modules/providers/domain/types";
import { createSessionsModule } from "../modules/sessions/sessions.module";
import { sessionsRepo } from "../modules/sessions/infrastructure/persistence/sqlite-session.repository";
import { createWorkerModule } from "../modules/worker/worker.module";
import { sessionStagingAdapter } from "../modules/worker/infrastructure/session-approval.service";
import { runGit } from "../modules/worker/infrastructure/workspace";

const sessionsRoutes = createSessionsModule().routes;

async function initGitRepo(dir: string): Promise<void> {
  await runGit(["init"], dir);
  await runGit(["config", "user.email", "test@orchestrator.local"], dir);
  await runGit(["config", "user.name", "Orchestrator Test"], dir);
  await writeFile(join(dir, "a.txt"), "initial-a\n");
  await runGit(["add", "-A"], dir);
  await runGit(["commit", "-m", "initial"], dir);
}

describe("Session approval staging, diff, approve, and reject", () => {
  let gitRepoDir: string;
  let plainRepoDir: string;
  const createdSessionIds: string[] = [];

  beforeEach(async () => {
    gitRepoDir = await mkdtemp(join(tmpdir(), "orch-approve-git-"));
    plainRepoDir = await mkdtemp(join(tmpdir(), "orch-approve-plain-"));
    await initGitRepo(gitRepoDir);
    await writeFile(join(plainRepoDir, "notes.txt"), "base-note\n");
  });

  afterEach(async () => {
    for (const id of createdSessionIds.splice(0)) {
      await sessionsRoutes.request(`/${id}`, { method: "DELETE" });
    }
    await rm(gitRepoDir, { recursive: true, force: true });
    await rm(plainRepoDir, { recursive: true, force: true });
  });

  test("stages dependent DAG edits in git worktree, exposes diff, and merges on approve", async () => {
    const workerId = "test:approval-git-worker";
    let step2SawStep1Edit = false;

    const worker: WorkerAgent = {
      id: workerId,
      group: "test",
      model: "approval-git-worker",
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
      executeTask: async (input) => {
        if (input.taskId === "step-1") {
          await writeFile(join(input.worktreePath, "a.txt"), "updated-a\n");
        } else {
          const currentA = await readFile(join(input.worktreePath, "a.txt"), "utf8");
          step2SawStep1Edit = currentA === "updated-a\n";
          await writeFile(join(input.worktreePath, "b.txt"), "derived-from-a\n");
        }
        return {
          success: true,
          summary: `done ${input.taskId}`,
          group: "test",
          model: "approval-git-worker",
          durationMs: 10,
        };
      },
    };
    registry.register(worker);

    const router: RouterPort = {
      classify: async () => ({
        strategy: "full-dag",
        category: "feature",
        recommendedWorker: "",
        targetFiles: [],
        reasoning: "Two dependent tasks",
        group: "test",
        model: "router",
      }),
    };

    const planner: PlannerPort = {
      createPlan: async () => ({
        goalSummary: "Dependent edits",
        group: "test",
        model: "planner",
        subtasks: [
          {
            id: "step-1",
            title: "Step 1",
            kind: "implement",
            mode: "write",
            instruction: "Edit a.txt",
            targetFiles: ["a.txt"],
            dependsOn: [],
            recommendedWorker: workerId,
            complexity: "low",
          },
          {
            id: "step-2",
            title: "Step 2",
            kind: "implement",
            mode: "write",
            instruction: "Create b.txt",
            targetFiles: ["b.txt"],
            dependsOn: ["step-1"],
            recommendedWorker: workerId,
            complexity: "low",
          },
        ],
      }),
    };

    const planExecutor = new PlanExecutionService({
      runner: createWorkerModule().runner,
      sessions: sessionsRepo,
      staging: sessionStagingAdapter,
    });
    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions: sessionsRepo,
      strategies: [
        new SingleWorkerStrategy(planExecutor),
        new FullDagStrategy({ planner, planExecutor }),
      ],
    });

    const doneEvents: DoneEvent[] = [];
    const emit: OrchestrateEventSink = async <K extends OrchestrateEventName>(
      event: K,
      data: OrchestrateEventMap[K],
    ) => {
      if (event === "done") {
        doneEvents.push(data as DoneEvent);
      }
    };

    const sessionId = await useCase.execute(
      { userGoal: "Edit files", repoPath: gitRepoDir, requireApproval: true },
      emit,
    );
    createdSessionIds.push(sessionId);

    const doneEvent = doneEvents[0];
    expect(step2SawStep1Edit).toBe(true);
    expect(doneEvent).toBeDefined();
    if (doneEvent && doneEvent.strategy !== "direct-answer") {
      expect(doneEvent.success).toBe(true);
      expect(doneEvent.awaitingApproval).toBe(true);
      expect(doneEvent.changedFiles).toEqual(["a.txt", "b.txt"]);
    }

    expect(await readFile(join(gitRepoDir, "a.txt"), "utf8")).toBe("initial-a\n");
    await expect(stat(join(gitRepoDir, "b.txt"))).rejects.toThrow();

    const diffRes = await sessionsRoutes.request(`/${sessionId}/diff`);
    expect(diffRes.status).toBe(200);
    const diffBody = (await diffRes.json()) as SessionDiff;
    expect(diffBody.strategyId).toBe("git-worktree");
    expect(diffBody.changedFiles).toEqual(["a.txt", "b.txt"]);
    expect(diffBody.diff).toContain("+updated-a");
    expect(diffBody.diff).toContain("+derived-from-a");

    const approveRes = await sessionsRoutes.request(`/${sessionId}/approve`, {
      method: "POST",
    });
    expect(approveRes.status).toBe(200);

    expect(await readFile(join(gitRepoDir, "a.txt"), "utf8")).toBe("updated-a\n");
    expect(await readFile(join(gitRepoDir, "b.txt"), "utf8")).toBe("derived-from-a\n");

    const stored = sessionsRepo.getSession(sessionId);
    expect(stored?.session.status).toBe("completed");
    expect(stored?.session.approval).toBeNull();
  });

  test("rejects pending git changes cleanly without mutating repository", async () => {
    const workerId = "test:approval-reject-worker";
    registry.register({
      id: workerId,
      group: "test",
      model: "approval-reject-worker",
      kind: "api",
      capabilities: {
        canPlan: false,
        canWork: true,
        editsFilesNatively: false,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 1,
        roles: ["code"],
        strengthTier: "fast",
      },
      healthCheck: async () => true,
      executeTask: async (input) => {
        await writeFile(join(input.worktreePath, "a.txt"), "rejected-edit\n");
        return {
          success: true,
          summary: "edited",
          group: "test",
          model: "approval-reject-worker",
          durationMs: 5,
        };
      },
    });

    const router: RouterPort = {
      classify: async () => ({
        strategy: "single-worker",
        category: "bugfix",
        recommendedWorker: workerId,
        targetFiles: ["a.txt"],
        reasoning: "Single edit",
        group: "test",
        model: "router",
      }),
    };

    const planExecutor = new PlanExecutionService({
      runner: createWorkerModule().runner,
      sessions: sessionsRepo,
      staging: sessionStagingAdapter,
    });
    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions: sessionsRepo,
      strategies: [new SingleWorkerStrategy(planExecutor)],
    });

    const sessionId = await useCase.execute(
      { userGoal: "Edit a.txt", repoPath: gitRepoDir, requireApproval: true },
      async () => {},
    );
    createdSessionIds.push(sessionId);

    const rejectRes = await sessionsRoutes.request(`/${sessionId}/reject`, {
      method: "POST",
    });
    expect(rejectRes.status).toBe(200);
    expect(await readFile(join(gitRepoDir, "a.txt"), "utf8")).toBe("initial-a\n");

    const stored = sessionsRepo.getSession(sessionId);
    expect(stored?.session.status).toBe("failed");
    expect(stored?.session.approval).toBeNull();
    expect(stored?.session.errorMessage).toBe("Changes rejected by user.");
  });

  test("supports temp-copy staging approval for non-git repos and skips approval on read-only runs", async () => {
    const workerId = "test:approval-plain-worker";
    let mode: "edit" | "readonly" = "edit";

    registry.register({
      id: workerId,
      group: "test",
      model: "approval-plain-worker",
      kind: "api",
      capabilities: {
        canPlan: false,
        canWork: true,
        editsFilesNatively: false,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 1,
        roles: ["code"],
        strengthTier: "fast",
      },
      healthCheck: async () => true,
      executeTask: async (input) => {
        if (mode === "edit") {
          await writeFile(join(input.worktreePath, "notes.txt"), "approved-note\n");
        }
        return {
          success: true,
          summary: mode,
          group: "test",
          model: "approval-plain-worker",
          durationMs: 5,
        };
      },
    });

    const router: RouterPort = {
      classify: async () => ({
        strategy: "single-worker",
        category: "feature",
        recommendedWorker: workerId,
        targetFiles: ["notes.txt"],
        reasoning: "Plain repo run",
        group: "test",
        model: "router",
      }),
    };

    const planExecutor = new PlanExecutionService({
      runner: createWorkerModule().runner,
      sessions: sessionsRepo,
      staging: sessionStagingAdapter,
    });
    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions: sessionsRepo,
      strategies: [new SingleWorkerStrategy(planExecutor)],
    });

    const editSessionId = await useCase.execute(
      { userGoal: "Edit notes", repoPath: plainRepoDir, requireApproval: true },
      async () => {},
    );
    createdSessionIds.push(editSessionId);

    expect(await readFile(join(plainRepoDir, "notes.txt"), "utf8")).toBe("base-note\n");

    const diffRes = await sessionsRoutes.request(`/${editSessionId}/diff`);
    expect(diffRes.status).toBe(200);
    const diffBody = (await diffRes.json()) as SessionDiff;
    expect(diffBody.strategyId).toBe("temp-copy");
    expect(diffBody.changedFiles).toEqual(["notes.txt"]);
    expect(diffBody.diff).toContain("+approved-note");

    const approveRes = await sessionsRoutes.request(`/${editSessionId}/approve`, {
      method: "POST",
    });
    expect(approveRes.status).toBe(200);
    expect(await readFile(join(plainRepoDir, "notes.txt"), "utf8")).toBe(
      "approved-note\n",
    );

    mode = "readonly";
    const readOnlySessionId = await useCase.execute(
      { userGoal: "Read notes", repoPath: plainRepoDir, requireApproval: true },
      async () => {},
    );
    createdSessionIds.push(readOnlySessionId);

    const readOnlyStored = sessionsRepo.getSession(readOnlySessionId);
    expect(readOnlyStored?.session.status).toBe("completed");
    expect(readOnlyStored?.session.approval).toBeNull();
  });
});
