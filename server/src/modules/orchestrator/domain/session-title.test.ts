import { describe, expect, test } from "bun:test";
import type {
  OrchestrateEventMap,
  OrchestrateEventName,
  OrchestrateEventSink,
  OrchestratorAgent,
  Session,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  SubtaskRun,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import type { SessionRepository } from "../../sessions/domain/session.repository";
import { OrchestrateTaskUseCase } from "../application/orchestrate.usecase";
import type {
  OrchestrationStrategy,
  RouterPort,
  SessionTitleGeneratorPort,
} from "../application/orchestrator.ports";
import { LlmSessionTitleGenerator } from "../infrastructure/session-title.adapter";
import { normalizeSessionTitle } from "./session-title";

class TitleStubSessionRepo implements SessionRepository {
  readonly titles = new Map<string, string>();
  readonly sessions = new Map<string, Session>();

  createSession(id: string, userGoal: string, repoPath: string): void {
    const now = Date.now();
    this.sessions.set(id, {
      id,
      title: null,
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

  setTitle(sessionId: string, title: string): void {
    this.titles.set(sessionId, title);
    const session = this.sessions.get(sessionId);
    if (session) {
      session.title = title;
    }
  }

  setRoute(): void {}
  setPlan(): void {}
  setApproval(): void {}
  completeSession(
    sessionId: string,
    _result: unknown,
    _durationMs?: number | null,
    status: SessionStatus = "completed",
  ): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.status = status;
    }
  }
  failSession(): void {}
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

function createNoopRouter(): RouterPort {
  return {
    async classify() {
      return {
        strategy: "direct-answer",
        category: "question",
        complexity: "low",
        language: "es",
        recommendedWorker: "",
        targetFiles: [],
        reasoning: "Simple question",
        group: "test",
        model: "router-fast",
      };
    },
  };
}

function createNoopStrategy(sessions: SessionRepository): OrchestrationStrategy {
  return {
    strategy: "direct-answer",
    async execute(ctx) {
      sessions.completeSession(ctx.sessionId, null, 1, "completed", ctx.turnId);
      await ctx.emit("done", {
        sessionId: ctx.sessionId,
        strategy: "direct-answer",
        success: true,
        answer: "done",
        group: "test",
        model: "fast",
        durationMs: 1,
      });
    },
  };
}

describe("session title generation", () => {
  test("normalizeSessionTitle strips quotes, collapses whitespace, and truncates long titles", () => {
    expect(normalizeSessionTitle('  "Refactorizar\n  rutas HTTP."  ')).toBe(
      "Refactorizar rutas HTTP",
    );
    expect(normalizeSessionTitle("   ")).toBeNull();
    const longTitle = "a".repeat(100);
    const normalized = normalizeSessionTitle(longTitle);
    expect(normalized?.length).toBe(80);
    expect(normalized?.endsWith("…")).toBe(true);
  });

  test("OrchestrateTaskUseCase generates, persists, and emits session:title on turn 1 only", async () => {
    const sessions = new TitleStubSessionRepo();
    let generatorCalls = 0;
    const titleGenerator: SessionTitleGeneratorPort = {
      async generateTitle() {
        generatorCalls += 1;
        return '"Resumen de prueba."';
      },
    };

    const useCase = new OrchestrateTaskUseCase({
      router: createNoopRouter(),
      sessions,
      strategies: [createNoopStrategy(sessions)],
      titleGenerator,
    });

    const emitted: Array<{
      event: OrchestrateEventName;
      data: OrchestrateEventMap[OrchestrateEventName];
    }> = [];
    const emit: OrchestrateEventSink = async (event, data) => {
      emitted.push({ event, data });
    };

    const sessionId = await useCase.execute(
      { userGoal: "Crea un resumen", repoPath: "/tmp/repo" },
      emit,
    );

    expect(generatorCalls).toBe(1);
    expect(sessions.titles.get(sessionId)).toBe("Resumen de prueba");
    expect(
      emitted.some(
        (e) =>
          e.event === "session:title" &&
          (e.data as OrchestrateEventMap["session:title"]).title ===
            "Resumen de prueba",
      ),
    ).toBe(true);

    await useCase.execute(
      { sessionId, userGoal: "Segundo turno", repoPath: "/tmp/repo" },
      emit,
    );
    expect(generatorCalls).toBe(1);
  });

  test("OrchestrateTaskUseCase ignores title generator failures without failing the session", async () => {
    const sessions = new TitleStubSessionRepo();
    const titleGenerator: SessionTitleGeneratorPort = {
      async generateTitle() {
        throw new Error("Title provider offline");
      },
    };

    const useCase = new OrchestrateTaskUseCase({
      router: createNoopRouter(),
      sessions,
      strategies: [createNoopStrategy(sessions)],
      titleGenerator,
    });

    const emitted: OrchestrateEventName[] = [];
    const emit: OrchestrateEventSink = async (event) => {
      emitted.push(event);
    };

    const sessionId = await useCase.execute(
      { userGoal: "Explica este repo", repoPath: "/tmp/repo" },
      emit,
    );

    expect(sessions.titles.has(sessionId)).toBe(false);
    expect(emitted).toContain("done");
    expect(emitted).not.toContain("error");
  });

  test("LlmSessionTitleGenerator uses a free orchestrator agent and normalizes structured output", async () => {
    const fakeAgent: OrchestratorAgent = {
      id: "free:fast",
      group: "free",
      model: "fast",
      kind: "api",
      capabilities: {
        canPlan: true,
        canWork: false,
        editsFilesNatively: false,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 2,
        roles: ["reasoning"],
        strengthTier: "fast",
      },
      async healthCheck() {
        return true;
      },
      async generateStructured<T>() {
        return { data: { title: "  'Agregar titulo a sesiones!'  " } as T };
      },
    };

    const adapter = new LlmSessionTitleGenerator({
      providers: {
        get: () => undefined,
        getOrchestrators: () => [fakeAgent],
      },
      loadSystemPrompt: async () => "Summarize title",
    });

    const title = await adapter.generateTitle("Quiero agregar titulos");
    expect(title).toBe("Agregar titulo a sesiones");
  });
});
