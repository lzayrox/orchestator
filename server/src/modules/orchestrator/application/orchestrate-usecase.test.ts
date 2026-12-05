import { describe, expect, test } from "bun:test";
import type {
  ExecutionNode,
  ExecutionPlan,
  OrchestrateEventMap,
  OrchestrateEventName,
  OrchestrateEventSink,
  OrchestratorAgent,
  ProgressLogEntry,
  Session,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  SubtaskRun,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import { OrchestrateTaskUseCase } from "./orchestrate.usecase";
import type {
  PlannerPort,
  RouterPort,
  RunnerPort,
  VerificationPort,
} from "./orchestrator.ports";
import { DirectAnswerStrategy } from "./strategies/direct-answer.strategy";
import { FullDagStrategy } from "./strategies/full-dag.strategy";
import { PlanExecutionService } from "./strategies/plan-execution.service";
import { SingleWorkerStrategy } from "./strategies/single-worker.strategy";
import type {
  CompleteExecutionNodeInput,
  SessionRepository,
  StartExecutionNodeInput,
} from "../../sessions/domain/session.repository";

class InMemorySessionRepository implements SessionRepository {
  readonly sessions = new Map<string, Session>();
  readonly subtasks = new Map<string, SubtaskRun[]>();
  readonly nodes = new Map<string, ExecutionNode[]>();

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
    this.subtasks.set(id, []);
    this.nodes.set(id, []);
  }

  startNode(node: StartExecutionNodeInput): void {
    const now = Date.now();
    const list = this.nodes.get(node.sessionId) ?? [];
    list.push({
      id: node.id,
      sessionId: node.sessionId,
      turnId: node.turnId,
      parentNodeId: node.parentNodeId,
      kind: node.kind,
      depth: node.depth,
      orderIndex: node.orderIndex,
      title: node.title,
      subtitle: node.subtitle ?? null,
      group: node.group ?? null,
      model: node.model ?? null,
      status: node.status ?? "running",
      input: node.input,
      output: undefined,
      usage: null,
      logEntries: [],
      error: null,
      dependsOn: node.dependsOn,
      targetFiles: node.targetFiles,
      offsetMs: node.offsetMs,
      durationMs: null,
      createdAt: now,
      updatedAt: now,
    });
    this.nodes.set(node.sessionId, list);
  }

  appendNodeLog(nodeId: string, entry: ProgressLogEntry): void {
    for (const list of this.nodes.values()) {
      const target = list.find((n) => n.id === nodeId);
      if (target) {
        target.logEntries.push(entry);
        return;
      }
    }
  }

  completeNode(nodeId: string, update: CompleteExecutionNodeInput): void {
    for (const list of this.nodes.values()) {
      const target = list.find((n) => n.id === nodeId);
      if (target) {
        target.status = update.status;
        target.durationMs = update.durationMs;
        if (update.group !== undefined) target.group = update.group;
        if (update.model !== undefined) target.model = update.model;
        if (update.output !== undefined) target.output = update.output;
        if (update.usage !== undefined) target.usage = update.usage;
        if (update.error !== undefined) target.error = update.error;
        return;
      }
    }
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

  startSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
  ): void {
    const list = this.subtasks.get(sessionId) ?? [];
    list.push({
      id: `${sessionId}:${taskId}`,
      sessionId,
      taskId,
      title,
      workerId,
      status: "running",
      summary: null,
      error: null,
      logs: "",
      durationMs: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    this.subtasks.set(sessionId, list);
  }

  appendSubtaskLog(sessionId: string, taskId: string, chunk: string): void {
    const item = this.subtasks
      .get(sessionId)
      ?.find((t) => t.taskId === taskId);
    if (item) item.logs += chunk;
  }

  completeSubtask(
    sessionId: string,
    taskId: string,
    output: WorkerTaskOutput,
  ): void {
    const item = this.subtasks
      .get(sessionId)
      ?.find((t) => t.taskId === taskId);
    if (item) {
      item.status = output.success ? "completed" : "failed";
      item.summary = output.summary;
      item.error = output.error ?? null;
      item.durationMs = output.durationMs;
    }
  }

  skipSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
    reason: string,
  ): void {
    const list = this.subtasks.get(sessionId) ?? [];
    list.push({
      id: `${sessionId}:${taskId}`,
      sessionId,
      taskId,
      title,
      workerId,
      status: "failed",
      summary: "Skipped due to failed upstream dependency.",
      error: reason,
      logs: "",
      durationMs: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    this.subtasks.set(sessionId, list);
  }

  listSessions(): Session[] {
    return [...this.sessions.values()];
  }

  getSession(sessionId: string): SessionDetail | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const nodes = this.nodes.get(sessionId) ?? [];
    return {
      session,
      subtasks: this.subtasks.get(sessionId) ?? [],
      turns: [],
      nodes,
    };
  }

  deleteSession(sessionId: string): boolean {
    this.subtasks.delete(sessionId);
    return this.sessions.delete(sessionId);
  }
}

type CapturedEvent = {
  [K in OrchestrateEventName]: { event: K; data: OrchestrateEventMap[K] };
}[OrchestrateEventName];

function createEventCollector(): {
  events: CapturedEvent[];
  emit: OrchestrateEventSink;
} {
  const events: CapturedEvent[] = [];
  const emit: OrchestrateEventSink = async (event, data) => {
    events.push({ event, data } as CapturedEvent);
  };
  return { events, emit };
}

describe("OrchestrateTaskUseCase end-to-end strategies and SSE event contract", () => {
  test("executes direct-answer without touching planner or runner and emits unified done event", async () => {
    const sessions = new InMemorySessionRepository();
    let plannerCalled = false;
    let runnerCalled = false;

    const router: RouterPort = {
      classify: async () => ({
        strategy: "direct-answer",
        category: "question",
        recommendedWorker: "",
        targetFiles: [],
        reasoning: "Pregunta conceptual.",
        group: "odu",
        model: "gemma-4-e4b",
        usage: { inputTokens: 100, outputTokens: 30, totalTokens: 130 },
      }),
    };

    const answerModel: OrchestratorAgent = {
      id: "odu:gemma-4-31b",
      group: "odu",
      model: "gemma-4-31b",
      kind: "api",
      capabilities: {
        canPlan: true,
        canWork: true,
        editsFilesNatively: false,
        supportsVision: true,
        costTier: "free",
        maxConcurrency: 3,
        roles: ["audit", "synthesis", "vision"],
        strengthTier: "balanced",
      },
      healthCheck: async () => true,
      generateStructured: async ({ schema }) => ({
        data: schema.parse({ answer: "SSE es unidireccional sobre HTTP." }),
        usage: { inputTokens: 200, outputTokens: 80, totalTokens: 280 },
      }),
    };

    const planner: PlannerPort = {
      createPlan: async () => {
        plannerCalled = true;
        throw new Error("Should not call planner");
      },
    };

    const runner: RunnerPort = {
      runPlan: async () => {
        runnerCalled = true;
        throw new Error("Should not call runner");
      },
    };

    const planExecutor = new PlanExecutionService({ runner, sessions });
    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [
        new DirectAnswerStrategy({
          sessions,
          resolveModel: () => answerModel,
          loadSystemPrompt: async () => "Direct answer prompt",
        }),
        new SingleWorkerStrategy(planExecutor),
        new FullDagStrategy({ planner, planExecutor }),
      ],
    });

    const { events, emit } = createEventCollector();
    const sessionId = await useCase.execute(
      { userGoal: "Que es SSE?", repoPath: "/tmp/repo" },
      emit,
    );

    expect(plannerCalled).toBe(false);
    expect(runnerCalled).toBe(false);
    expect(events.map((e) => e.event)).toEqual([
      "session",
      "node:start",
      "node:start",
      "node:complete",
      "node:start",
      "node:complete",
      "done",
      "node:complete",
    ]);

    const doneEvent = events.find((e) => e.event === "done");
    expect(doneEvent?.event).toBe("done");
    if (
      doneEvent?.event === "done" &&
      doneEvent.data.strategy === "direct-answer"
    ) {
      expect(doneEvent.data.sessionId).toBe(sessionId);
      expect(doneEvent.data.success).toBe(true);
      expect(doneEvent.data.group).toBe("odu");
      expect(doneEvent.data.model).toBe("gemma-4-31b");
      expect(doneEvent.data.answer).toContain("SSE");
      expect(doneEvent.data.usage).toEqual({
        inputTokens: 300,
        outputTokens: 110,
        totalTokens: 410,
      });
    }

    const stored = sessions.getSession(sessionId);
    expect(stored?.session.status).toBe("completed");
    expect(stored?.session.strategy).toBe("direct-answer");
  });

  test("executes full-dag with failure + skipped downstream subtask persisted and emitted", async () => {
    const sessions = new InMemorySessionRepository();

    const router: RouterPort = {
      classify: async () => ({
        strategy: "full-dag",
        category: "question",
        recommendedWorker: "",
        targetFiles: [],
        reasoning: "Auditoria amplia.",
        group: "odu",
        model: "gemma-4-e4b",
      }),
    };

    const planner: PlannerPort = {
      createPlan: async () => ({
        goalSummary: "Audit",
        group: "codex",
        model: "gpt-6.2-astra",
        subtasks: [
          {
            id: "audit-1",
            title: "Audit 1",
            kind: "audit",
            mode: "read-only",
            instruction: "Inspect",
            targetFiles: [],
            dependsOn: [],
            recommendedWorker: "odu:gemma-4-31b",
            complexity: "low",
          },
          {
            id: "synthesis",
            title: "Synthesis",
            kind: "synthesis",
            mode: "read-only",
            instruction: "Combine",
            targetFiles: [],
            dependsOn: ["audit-1"],
            recommendedWorker: "odu:gemma-4-31b",
            complexity: "low",
          },
        ],
      }),
    };

    const runner: RunnerPort = {
      runPlan: async (plan, _repoPath, options) => {
        const first = plan.subtasks[0]!;
        const second = plan.subtasks[1]!;
        const failedOutput: WorkerTaskOutput = {
          success: false,
          summary: "Timed out",
          group: "odu",
          model: "gemma-4-31b",
          durationMs: 120,
          error: "TIMEOUT_EXCEEDED",
        };
        const skippedOutput: WorkerTaskOutput = {
          success: false,
          summary: "Skipped due to failed upstream dependency.",
          group: "odu",
          model: "gemma-4-31b",
          durationMs: 0,
          error: "DEPENDENCY_FAILED",
        };

        options?.callbacks?.onTaskStart?.(first, "odu:gemma-4-31b", {
          group: "odu",
          model: "gemma-4-31b",
        });
        options?.callbacks?.onTaskProgress?.(first.id, {
          type: "info",
          text: "reading files",
        });
        options?.callbacks?.onTaskComplete?.(first, failedOutput);
        options?.callbacks?.onTaskSkipped?.(
          second,
          "odu:gemma-4-31b",
          { group: "odu", model: "gemma-4-31b" },
          ["audit-1"],
          skippedOutput,
        );

        return {
          success: false,
          results: {
            [first.id]: failedOutput,
            [second.id]: skippedOutput,
          },
          durationMs: 125,
        };
      },
    };

    const planExecutor = new PlanExecutionService({ runner, sessions });
    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [
        new SingleWorkerStrategy(planExecutor),
        new FullDagStrategy({ planner, planExecutor }),
      ],
    });

    const { events, emit } = createEventCollector();
    const sessionId = await useCase.execute(
      { userGoal: "Audita todo", repoPath: "/tmp/repo" },
      emit,
    );

    const startedKinds = events
      .filter((e) => e.event === "node:start")
      .map((e) => (e.event === "node:start" ? e.data.kind : ""));
    expect(startedKinds).toEqual([
      "primary",
      "route",
      "plan",
      "subtask",
      "synthesis",
    ]);
    expect(events.some((e) => e.event === "node:progress")).toBe(true);
    expect(events.some((e) => e.event === "done")).toBe(true);

    const detail = sessions.getSession(sessionId);
    expect(detail?.session.status).toBe("failed");
    const taskNodes = (detail?.nodes ?? []).filter(
      (n) => n.kind === "subtask" || n.kind === "synthesis",
    );
    expect(taskNodes.length).toBe(2);
    expect(taskNodes[0]?.logEntries[0]?.text).toBe("reading files");
    expect(taskNodes[1]?.subtitle).toBe("synthesis");
    expect(taskNodes[1]?.error).toBe("DEPENDENCY_FAILED");
  });

  test("marks session failed and emits error event when router throws", async () => {
    const sessions = new InMemorySessionRepository();
    const router: RouterPort = {
      classify: async () => {
        throw new Error("Router provider offline");
      },
    };

    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [],
    });

    const { events, emit } = createEventCollector();
    const sessionId = await useCase.execute(
      { userGoal: "Test error", repoPath: "/tmp/repo" },
      emit,
    );

    expect(events.map((e) => e.event)).toEqual([
      "session",
      "node:start",
      "node:start",
      "node:complete",
      "node:complete",
      "error",
    ]);
    const stored = sessions.getSession(sessionId);
    expect(stored?.session.status).toBe("failed");
    expect(stored?.session.errorMessage).toBe("Router provider offline");
  });

  test("does not create a ghost session when signal is already aborted", async () => {
    const sessions = new InMemorySessionRepository();
    let routerCalled = false;
    const router: RouterPort = {
      classify: async () => {
        routerCalled = true;
        throw new Error("Should not be called");
      },
    };

    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [],
    });

    const controller = new AbortController();
    controller.abort();

    const { events, emit } = createEventCollector();
    const sessionId = await useCase.execute(
      { userGoal: "Aborted early", repoPath: "/tmp/repo" },
      emit,
      controller.signal,
    );

    expect(routerCalled).toBe(false);
    expect(sessions.getSession(sessionId)).toBeNull();
    expect(events.map((e) => e.event)).toEqual(["error"]);
    expect(events[0]?.data).toEqual({
      sessionId,
      message: "Execution aborted by client.",
    });
  });

  test("stops before strategy execution when signal aborts during routing", async () => {
    const sessions = new InMemorySessionRepository();
    const controller = new AbortController();
    let strategyExecuted = false;

    const router: RouterPort = {
      classify: async () => {
        controller.abort();
        return {
          strategy: "direct-answer",
          category: "question",
          recommendedWorker: "api:fast",
          targetFiles: [],
          reasoning: "simple",
          group: "api",
          model: "fast",
        };
      },
    };

    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [
        {
          strategy: "direct-answer",
          execute: async () => {
            strategyExecuted = true;
          },
        },
      ],
    });

    const { events, emit } = createEventCollector();
    const sessionId = await useCase.execute(
      { userGoal: "Cancel mid-flight", repoPath: "/tmp/repo" },
      emit,
      controller.signal,
    );

    expect(strategyExecuted).toBe(false);
    expect(events.map((e) => e.event)).toEqual([
      "session",
      "node:start",
      "node:start",
      "node:complete",
      "node:complete",
      "error",
    ]);
    const stored = sessions.getSession(sessionId);
    expect(stored?.session.status).toBe("failed");
    expect(stored?.session.errorMessage).toBe("Execution aborted by client.");
  });

  test("emits error without calling failSession when createSession throws", async () => {
    const sessions = new InMemorySessionRepository();
    let failCalled = false;
    sessions.createSession = () => {
      throw new Error("SQLite disk full");
    };
    sessions.failSession = () => {
      failCalled = true;
    };

    const router: RouterPort = {
      classify: async () => {
        throw new Error("Should not be called");
      },
    };

    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [],
    });

    const { events, emit } = createEventCollector();
    const sessionId = await useCase.execute(
      { userGoal: "DB failure", repoPath: "/tmp/repo" },
      emit,
    );

    expect(failCalled).toBe(false);
    expect(events.map((e) => e.event)).toEqual(["error"]);
    expect(events[0]?.data).toEqual({
      sessionId,
      message: "SQLite disk full",
    });
  });

  test("dynamically runs post-verification synthesis after verify for multi-subtask write full-dag plans", async () => {
    const sessions = new InMemorySessionRepository();
    const runPlanCalls: ExecutionPlan[] = [];

    const router: RouterPort = {
      classify: async () => ({
        strategy: "full-dag",
        category: "feature",
        complexity: "medium",
        recommendedWorker: "",
        targetFiles: [],
        reasoning: "Multi-file feature implementation.",
        group: "odu",
        model: "gemma-4-e4b",
      }),
    };

    const planner: PlannerPort = {
      createPlan: async () => ({
        goalSummary: "Add auth module",
        group: "odu",
        model: "gpt-oss-120b",
        subtasks: [
          {
            id: "add-auth-domain",
            title: "Add auth domain",
            kind: "implement",
            mode: "write",
            instruction: "Create auth domain entities",
            targetFiles: ["src/auth/domain.ts"],
            dependsOn: [],
            recommendedWorker: "odu:qwen3-coder-next",
            complexity: "medium",
          },
          {
            id: "add-auth-service",
            title: "Add auth service",
            kind: "implement",
            mode: "write",
            instruction: "Create auth service",
            targetFiles: ["src/auth/service.ts"],
            dependsOn: ["add-auth-domain"],
            recommendedWorker: "odu:qwen3-coder-next",
            complexity: "medium",
          },
        ],
      }),
    };

    const runner: RunnerPort = {
      runPlan: async (plan, _repoPath, options) => {
        runPlanCalls.push(plan);
        const results: Record<string, WorkerTaskOutput> = {};
        for (const task of plan.subtasks) {
          const output: WorkerTaskOutput = {
            success: true,
            summary: `Completed ${task.id}`,
            group: "odu",
            model:
              task.kind === "synthesis" ? "gpt-oss-120b" : "qwen3-coder-next",
            durationMs: 25,
          };
          options?.callbacks?.onTaskStart?.(task, task.recommendedWorker, {
            group: output.group,
            model: output.model,
          });
          options?.callbacks?.onTaskComplete?.(task, output);
          results[task.id] = output;
        }
        return {
          success: true,
          results,
          durationMs: 50,
        };
      },
    };

    const planExecutor = new PlanExecutionService({
      runner,
      sessions,
      selectSynthesisWorker: async () => "odu:gpt-oss-120b",
    });
    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [
        new SingleWorkerStrategy(planExecutor),
        new FullDagStrategy({ planner, planExecutor }),
      ],
    });

    const { events, emit } = createEventCollector();
    const sessionId = await useCase.execute(
      { userGoal: "Implementa modulo auth", repoPath: "/tmp/non-existent-verify-repo" },
      emit,
    );

    const planComplete = events.find(
      (e) =>
        e.event === "node:complete" &&
        e.data.nodeId.endsWith(":plan"),
    );
    expect(planComplete?.event).toBe("node:complete");

    const startedTaskSubtitles = events
      .filter(
        (e) =>
          e.event === "node:start" &&
          (e.data.kind === "subtask" ||
            e.data.kind === "verify" ||
            e.data.kind === "synthesis"),
      )
      .map((e) => (e.event === "node:start" ? e.data.subtitle : ""));
    expect(startedTaskSubtitles).toEqual([
      "add-auth-domain",
      "add-auth-service",
      "verify-pass-1",
      "synthesis-final",
    ]);

    expect(runPlanCalls.length).toBe(2);
    const synthSubtask = runPlanCalls[1]?.subtasks[0];
    expect(synthSubtask?.id).toBe("synthesis-final");
    expect(synthSubtask?.kind).toBe("synthesis");
    expect(synthSubtask?.mode).toBe("read-only");
    expect(synthSubtask?.recommendedWorker).toBe("odu:gpt-oss-120b");
    expect(synthSubtask?.instruction).toContain("[verify-pass-1]");

    const stored = sessions.getSession(sessionId);
    expect(stored?.session.status).toBe("completed");
  });

  test("passes prior turns to a single worker on follow-up requests", async () => {
    const sessions = new (class extends InMemorySessionRepository {
      override getSession(sessionId: string): SessionDetail | null {
        const detail = super.getSession(sessionId);
        if (!detail) return null;

        return {
          ...detail,
          turns: [{
            ...detail.session,
            id: "first-turn",
            sessionId,
            turnIndex: 1,
            subtasks: detail.subtasks,
          }],
        };
      }
    })();
    const instructions: string[] = [];
    const router: RouterPort = {
      classify: async () => ({
        strategy: "single-worker",
        category: "question",
        complexity: "low",
        language: "es",
        recommendedWorker: "odu:gpt-oss-120b",
        targetFiles: [],
        reasoning: "Inspect the repository",
        group: "odu",
        model: "gemma-4-12b",
      }),
    };
    const runner: RunnerPort = {
      runPlan: async (plan) => {
        instructions.push(...plan.subtasks.map((task) => task.instruction));
        return { success: true, results: {}, durationMs: 5 };
      },
    };
    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [
        new SingleWorkerStrategy(new PlanExecutionService({ runner, sessions })),
      ],
    });
    const { emit } = createEventCollector();
    const repoPath = "/tmp/repo";
    const firstGoal = "¿Se genera un título al crear una sesión?";
    const followUp = "¿Puedes revisar el repo y ver si está implementado?";

    const sessionId = await useCase.execute({ userGoal: firstGoal, repoPath }, emit);
    await useCase.execute({ sessionId, userGoal: followUp, repoPath }, emit);

    expect(instructions).toHaveLength(2);
    expect(instructions[0]).toBe(firstGoal);
    expect(instructions[1]).toContain(`User: ${firstGoal}`);
    expect(instructions[1]).toEndWith(`[Current User Request]\n${followUp}`);
  });

  test("spawns recursive repair child nodes when verification fails and stops at MAX_REPAIR_DEPTH", async () => {
    const sessions = new InMemorySessionRepository();
    let verifyCalls = 0;

    const router: RouterPort = {
      classify: async () => ({
        strategy: "single-worker",
        category: "feature",
        complexity: "low",
        language: "en",
        recommendedWorker: "odu:qwen3-coder-next",
        targetFiles: ["src/app.ts"],
        reasoning: "Single file edit",
        group: "odu",
        model: "gemma-4-12b",
      }),
    };

    const runner: RunnerPort = {
      runPlan: async (plan, _repoPath, options) => {
        const results: Record<string, WorkerTaskOutput> = {};
        for (const task of plan.subtasks) {
          options?.callbacks?.onTaskStart?.(task, task.recommendedWorker, {
            group: "odu",
            model: "qwen3-coder-next",
          });
          const out: WorkerTaskOutput = {
            success: true,
            summary: `Executed ${task.id}`,
            group: "odu",
            model: "qwen3-coder-next",
            durationMs: 5,
          };
          results[task.id] = out;
          options?.callbacks?.onTaskComplete?.(task, out);
        }
        return { success: true, results, durationMs: 5 };
      },
    };

    const verification: VerificationPort = {
      runVerificationSuite: async () => {
        verifyCalls += 1;
        return {
          commandsRun: [
            { label: "test", passed: false, exitCode: 1, output: "Test failed" },
          ],
          passed: false,
          summary: `Verification failure #${verifyCalls}`,
        };
      },
      selectNativeCodeWorker: async () => null,
      selectSynthesisWorkerId: async () => null,
    };

    const planExecutor = new PlanExecutionService({
      runner,
      sessions,
      router,
      verification,
    });

    const useCase = new OrchestrateTaskUseCase({
      router,
      sessions,
      strategies: [new SingleWorkerStrategy(planExecutor)],
    });

    const { emit } = createEventCollector();
    const sessionId = await useCase.execute(
      { userGoal: "Add broken feature", repoPath: "/tmp/repo" },
      emit,
    );

    const detail = sessions.getSession(sessionId);
    const nodes = detail?.nodes ?? [];
    const repairNodes = nodes.filter((n) => n.kind === "repair");
    const verifyNodes = nodes.filter((n) => n.kind === "verify");

    expect(repairNodes.length).toBe(2);
    expect(repairNodes[0]?.depth).toBe(1);
    expect(repairNodes[1]?.depth).toBe(2);
    expect(repairNodes[1]?.parentNodeId).toBe(repairNodes[0]?.id);
    expect(verifyNodes.length).toBe(3);
    expect(detail?.session.status).toBe("failed");
  });
});
