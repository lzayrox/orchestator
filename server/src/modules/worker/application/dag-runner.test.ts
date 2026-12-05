import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExecutionPlan,
  ProgressCallback,
  WorkerTaskInput,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import { registry } from "../../providers/registry";
import type { WorkerAgent } from "../../providers/domain/types";
import { createWorkerModule } from "../worker.module";

function createTestWorker(config: {
  id: string;
  maxConcurrency: number;
  handler: (
    input: WorkerTaskInput,
    onProgress?: ProgressCallback,
  ) => Promise<WorkerTaskOutput>;
}): WorkerAgent {
  const [group = "test", model = config.id] = config.id.split(":");
  return {
    id: config.id,
    group,
    model,
    kind: "api",
    capabilities: {
      canPlan: false,
      canWork: true,
      editsFilesNatively: false,
      supportsVision: false,
      costTier: "free",
      maxConcurrency: config.maxConcurrency,
      roles: ["code", "audit", "synthesis"],
      strengthTier: "balanced",
    },
    healthCheck: async () => true,
    executeTask: config.handler,
  };
}

describe("DagRunner real scheduling, concurrency, and failure propagation", () => {
  let repoDir: string;

  beforeEach(async () => {
    repoDir = await mkdtemp(join(tmpdir(), "orch-dag-repo-"));
  });

  afterEach(async () => {
    await rm(repoDir, { recursive: true, force: true });
  });

  test("enforces per-provider maxConcurrency while running independent tasks in parallel", async () => {
    let active = 0;
    let maxObserved = 0;
    const workerId = "test:concurrency-cap-2";

    registry.register(
      createTestWorker({
        id: workerId,
        maxConcurrency: 2,
        handler: async (input) => {
          active++;
          maxObserved = Math.max(maxObserved, active);
          await Bun.sleep(40);
          active--;
          return {
            success: true,
            summary: `done ${input.taskId}`,
            group: "test",
            model: "concurrency-cap-2",
            durationMs: 40,
          };
        },
      }),
    );

    const plan: ExecutionPlan = {
      goalSummary: "Parallel batch",
      subtasks: ["t1", "t2", "t3", "t4"].map((id) => ({
        id,
        title: id,
        kind: "implement",
        mode: "write",
        instruction: `run ${id}`,
        targetFiles: [],
        dependsOn: [],
        recommendedWorker: workerId,
        complexity: "low",
      })),
    };

    const runner = createWorkerModule().runner;
    const res = await runner.runPlan(plan, repoDir);

    expect(res.success).toBe(true);
    expect(maxObserved).toBe(2);
    expect(Object.keys(res.results).sort()).toEqual(["t1", "t2", "t3", "t4"]);
  });

  test("injects upstream dependency summaries into downstream synthesis tasks", async () => {
    const workerId = "test:map-reduce";
    const executionOrder: string[] = [];
    let receivedSynthesisContext = "";

    registry.register(
      createTestWorker({
        id: workerId,
        maxConcurrency: 3,
        handler: async (input) => {
          executionOrder.push(input.taskId);
          if (input.taskId === "reduce") {
            receivedSynthesisContext = input.systemContext ?? "";
          } else {
            await Bun.sleep(15);
          }
          return {
            success: true,
            summary: `summary-from-${input.taskId}`,
            group: "test",
            model: "map-reduce",
            durationMs: 15,
          };
        },
      }),
    );

    const plan: ExecutionPlan = {
      goalSummary: "Map-Reduce audit",
      subtasks: [
        {
          id: "map-a",
          title: "Map A",
          kind: "audit",
          mode: "read-only",
          instruction: "Inspect A",
          targetFiles: [],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "map-b",
          title: "Map B",
          kind: "audit",
          mode: "read-only",
          instruction: "Inspect B",
          targetFiles: [],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "reduce",
          title: "Consolidate",
          kind: "synthesis",
          mode: "read-only",
          instruction: "Synthesize",
          targetFiles: [],
          dependsOn: ["map-a", "map-b"],
          recommendedWorker: workerId,
          complexity: "low",
        },
      ],
    };

    const runner = createWorkerModule().runner;
    const res = await runner.runPlan(plan, repoDir);

    expect(res.success).toBe(true);
    expect(executionOrder[executionOrder.length - 1]).toBe("reduce");
    expect(receivedSynthesisContext).toContain("[Completed Dependency: map-a]");
    expect(receivedSynthesisContext).toContain("summary-from-map-a");
    expect(receivedSynthesisContext).toContain("[Completed Dependency: map-b]");
    expect(receivedSynthesisContext).toContain("summary-from-map-b");
  });

  test("cascades skips via onTaskSkipped when upstream fails while independent tasks still succeed", async () => {
    const workerId = "test:cascade-fail";
    const executed: string[] = [];
    const skipped: Array<{ taskId: string; failedDependencies: string[] }> = [];

    registry.register(
      createTestWorker({
        id: workerId,
        maxConcurrency: 2,
        handler: async (input) => {
          executed.push(input.taskId);
          if (input.taskId === "task-a") {
            throw new Error("Simulated worker crash");
          }
          return {
            success: true,
            summary: `ok ${input.taskId}`,
            group: "test",
            model: "cascade-fail",
            durationMs: 5,
          };
        },
      }),
    );

    const plan: ExecutionPlan = {
      goalSummary: "Cascade test",
      subtasks: [
        {
          id: "task-a",
          title: "Root failure",
          kind: "implement",
          mode: "write",
          instruction: "Fail",
          targetFiles: [],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "task-b",
          title: "Dependent B",
          kind: "implement",
          mode: "write",
          instruction: "Depends on A",
          targetFiles: [],
          dependsOn: ["task-a"],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "task-c",
          title: "Dependent C",
          kind: "implement",
          mode: "write",
          instruction: "Depends on B",
          targetFiles: [],
          dependsOn: ["task-b"],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "task-d",
          title: "Independent D",
          kind: "implement",
          mode: "write",
          instruction: "Runs regardless",
          targetFiles: [],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
      ],
    };

    const runner = createWorkerModule().runner;
    const res = await runner.runPlan(plan, repoDir, {
      callbacks: {
        onTaskSkipped: (task, _workerId, _meta, failedDependencies) => {
          skipped.push({ taskId: task.id, failedDependencies });
        },
      },
    });

    expect(res.success).toBe(false);
    expect(executed.sort()).toEqual(["task-a", "task-d"]);
    expect(res.results["task-a"]?.error).toBe("Simulated worker crash");
    expect(res.results["task-d"]?.success).toBe(true);
    expect(res.results["task-b"]?.error).toBe("DEPENDENCY_FAILED");
    expect(res.results["task-c"]?.error).toBe("DEPENDENCY_FAILED");
    expect(skipped).toEqual([
      { taskId: "task-b", failedDependencies: ["task-a"] },
      { taskId: "task-c", failedDependencies: ["task-b"] },
    ]);
  });

  test("propagates failure skips across multi-hop dependencies regardless of subtask order", async () => {
    const workerId = "test:reverse-cascade-fail";
    const skipped: Array<{ taskId: string; failedDependencies: string[] }> = [];

    registry.register(
      createTestWorker({
        id: workerId,
        maxConcurrency: 2,
        handler: async (input) => {
          return {
            success: false,
            summary: `failed ${input.taskId}`,
            group: "test",
            model: "reverse-cascade-fail",
            durationMs: 5,
            error: "ROOT_FAILED",
          };
        },
      }),
    );

    const plan: ExecutionPlan = {
      goalSummary: "Reverse ordered chain",
      subtasks: [
        {
          id: "task-c",
          title: "Dependent C",
          kind: "implement",
          mode: "write",
          instruction: "Depends on B",
          targetFiles: [],
          dependsOn: ["task-b"],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "task-b",
          title: "Dependent B",
          kind: "implement",
          mode: "write",
          instruction: "Depends on A",
          targetFiles: [],
          dependsOn: ["task-a"],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "task-a",
          title: "Root A",
          kind: "implement",
          mode: "write",
          instruction: "Fails at root",
          targetFiles: [],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
      ],
    };

    const runner = createWorkerModule().runner;
    const res = await runner.runPlan(plan, repoDir, {
      callbacks: {
        onTaskSkipped: (task, _workerId, _meta, failedDependencies) => {
          skipped.push({ taskId: task.id, failedDependencies });
        },
      },
    });

    expect(res.success).toBe(false);
    expect(res.results["task-a"]?.error).toBe("ROOT_FAILED");
    expect(res.results["task-b"]?.error).toBe("DEPENDENCY_FAILED");
    expect(res.results["task-c"]?.error).toBe("DEPENDENCY_FAILED");
    expect(skipped).toEqual([
      { taskId: "task-b", failedDependencies: ["task-a"] },
      { taskId: "task-c", failedDependencies: ["task-b"] },
    ]);
  });

  test("preserves disjoint file edits and detects conflicts in parallel temp-copy runs", async () => {
    await writeFile(join(repoDir, "a.txt"), "initial-a\n");
    await writeFile(join(repoDir, "b.txt"), "initial-b\n");
    await writeFile(join(repoDir, "remove-me.txt"), "old\n");

    const workerId = "test:temp-copy-parallel";
    registry.register(
      createTestWorker({
        id: workerId,
        maxConcurrency: 2,
        handler: async (input) => {
          if (input.taskId === "edit-a") {
            await Bun.sleep(10);
            await writeFile(join(input.worktreePath, "a.txt"), "updated-a\n");
            await writeFile(
              join(input.worktreePath, "created-a.txt"),
              "new-a\n",
            );
          } else {
            await Bun.sleep(25);
            await writeFile(join(input.worktreePath, "b.txt"), "updated-b\n");
            await rm(join(input.worktreePath, "remove-me.txt"));
          }
          return {
            success: true,
            summary: `done ${input.taskId}`,
            group: "test",
            model: "temp-copy-parallel",
            durationMs: 25,
          };
        },
      }),
    );

    const plan: ExecutionPlan = {
      goalSummary: "Parallel disjoint edits",
      subtasks: [
        {
          id: "edit-a",
          title: "Edit A",
          kind: "implement",
          mode: "write",
          instruction: "Update a.txt",
          targetFiles: ["a.txt"],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "edit-b",
          title: "Edit B",
          kind: "implement",
          mode: "write",
          instruction: "Update b.txt and remove remove-me.txt",
          targetFiles: ["b.txt"],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
      ],
    };

    const runner = createWorkerModule().runner;
    const res = await runner.runPlan(plan, repoDir, {
      isolateWithoutGit: true,
    });

    expect(res.success).toBe(true);
    expect(await readFile(join(repoDir, "a.txt"), "utf8")).toBe("updated-a\n");
    expect(await readFile(join(repoDir, "created-a.txt"), "utf8")).toBe(
      "new-a\n",
    );
    expect(await readFile(join(repoDir, "b.txt"), "utf8")).toBe("updated-b\n");
    await expect(stat(join(repoDir, "remove-me.txt"))).rejects.toThrow();

    await writeFile(join(repoDir, "shared.txt"), "v0\n");
    const conflictWorkerId = "test:temp-copy-conflict";
    let secondWorktreePath = "";

    registry.register(
      createTestWorker({
        id: conflictWorkerId,
        maxConcurrency: 2,
        handler: async (input) => {
          if (input.taskId === "first") {
            await Bun.sleep(10);
            await writeFile(
              join(input.worktreePath, "shared.txt"),
              "v1-first\n",
            );
          } else {
            secondWorktreePath = input.worktreePath;
            await Bun.sleep(30);
            await writeFile(
              join(input.worktreePath, "shared.txt"),
              "v2-second\n",
            );
          }
          return {
            success: true,
            summary: `done ${input.taskId}`,
            group: "test",
            model: "temp-copy-conflict",
            durationMs: 30,
          };
        },
      }),
    );

    const conflictPlan: ExecutionPlan = {
      goalSummary: "Conflicting edits",
      subtasks: [
        {
          id: "first",
          title: "First",
          kind: "implement",
          mode: "write",
          instruction: "Edit shared.txt",
          targetFiles: ["shared.txt"],
          dependsOn: [],
          recommendedWorker: conflictWorkerId,
          complexity: "low",
        },
        {
          id: "second",
          title: "Second",
          kind: "implement",
          mode: "write",
          instruction: "Edit shared.txt differently",
          targetFiles: ["shared.txt"],
          dependsOn: [],
          recommendedWorker: conflictWorkerId,
          complexity: "low",
        },
      ],
    };

    const conflictRes = await runner.runPlan(conflictPlan, repoDir, {
      isolateWithoutGit: true,
    });

    try {
      expect(conflictRes.success).toBe(false);
      expect(conflictRes.results["first"]?.success).toBe(true);
      expect(conflictRes.results["second"]?.success).toBe(false);
      expect(conflictRes.results["second"]?.error).toContain(
        "Temp copy merge conflict",
      );
      expect(await readFile(join(repoDir, "shared.txt"), "utf8")).toBe(
        "v1-first\n",
      );
      expect(
        await readFile(join(secondWorktreePath, "shared.txt"), "utf8"),
      ).toBe("v2-second\n");
    } finally {
      if (secondWorktreePath) {
        await rm(secondWorktreePath, { recursive: true, force: true });
      }
    }
  });

  test("runs read-only subtasks directly on repoPath without creating temp copies", async () => {
    const workerId = "test:readonly-direct";
    let receivedWorktreePath = "";
    let receivedMode = "";

    registry.register(
      createTestWorker({
        id: workerId,
        maxConcurrency: 2,
        handler: async (input) => {
          receivedWorktreePath = input.worktreePath;
          receivedMode = input.mode;
          return {
            success: true,
            summary: "audit ok",
            group: "test",
            model: "readonly-direct",
            durationMs: 5,
          };
        },
      }),
    );

    const plan: ExecutionPlan = {
      goalSummary: "Read-only audit",
      subtasks: [
        {
          id: "audit-1",
          title: "Audit",
          kind: "audit",
          mode: "read-only",
          instruction: "Inspect files",
          targetFiles: ["a.txt"],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
      ],
    };

    const runner = createWorkerModule().runner;
    const res = await runner.runPlan(plan, repoDir, {
      isolateWithoutGit: true,
    });

    expect(res.success).toBe(true);
    expect(receivedMode).toBe("read-only");
    expect(receivedWorktreePath).toBe(repoDir);
  });

  test("captures workspace creation errors cleanly and cascade-skips dependent tasks", async () => {
    const workerId = "test:ws-fail-worker";
    registry.register(
      createTestWorker({
        id: workerId,
        maxConcurrency: 2,
        handler: async () => ({
          success: true,
          summary: "should not run",
          group: "test",
          model: "ws-fail-worker",
          durationMs: 1,
        }),
      }),
    );

    const skipped: string[] = [];
    const completed: string[] = [];
    const runner = createWorkerModule({
      workspaceManager: {
        async create() {
          throw new Error("disk full while creating worktree");
        },
      },
    }).runner;

    const plan: ExecutionPlan = {
      goalSummary: "Workspace creation failure",
      subtasks: [
        {
          id: "t1",
          title: "Task 1",
          kind: "implement",
          mode: "write",
          instruction: "edit a",
          targetFiles: [],
          dependsOn: [],
          recommendedWorker: workerId,
          complexity: "low",
        },
        {
          id: "t2",
          title: "Task 2",
          kind: "implement",
          mode: "write",
          instruction: "edit b",
          targetFiles: [],
          dependsOn: ["t1"],
          recommendedWorker: workerId,
          complexity: "low",
        },
      ],
    };

    const res = await runner.runPlan(plan, repoDir, {
      callbacks: {
        onTaskComplete: (task) => completed.push(task.id),
        onTaskSkipped: (task) => skipped.push(task.id),
      },
    });

    expect(res.success).toBe(false);
    expect(res.results.t1?.success).toBe(false);
    expect(res.results.t1?.error).toContain("disk full while creating worktree");
    expect(completed).toEqual(["t1"]);
    expect(skipped).toEqual(["t2"]);
  });
});
