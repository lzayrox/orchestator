import { describe, expect, test } from "bun:test";
import { createOrchestratorModule } from "../modules/orchestrator/orchestrator.module";
import { createCliGroup } from "../modules/providers/group";
import { createProvidersModule } from "../modules/providers/providers.module";
import { ProviderRegistry } from "../modules/providers/registry";
import { SessionMapper } from "../modules/sessions/infrastructure/persistence/session.mapper";
import { createSessionsModule } from "../modules/sessions/sessions.module";
import { sessionsRepo } from "../modules/sessions/infrastructure/persistence/sqlite-session.repository";
import {
  parseAgyUsage,
  parseCodexUsage,
  sumTokenUsage,
} from "../utils/token-usage";

const orchestrateRoutes = createOrchestratorModule().routes;
const providersRoutes = createProvidersModule().routes;
const sessionsRoutes = createSessionsModule().routes;

describe("ProviderRegistry group deduplication and capability override merging", () => {
  test("deduplicates healthCheck per group and preserves defaultCapabilities on partial overrides", async () => {
    let healthChecks = 0;

    const baseGroup = createCliGroup({
      id: "demo",
      binary: "sh",
      buildArgs: ({ prompt }) => ["-c", prompt],
      discoverModels: async () => ["model-fast\textra", "model-pro"],
      defaultCapabilities: {
        canPlan: false,
        canWork: true,
        editsFilesNatively: true,
        supportsVision: true,
        costTier: "subscription",
        maxConcurrency: 2,
        roles: ["code", "audit", "reasoning", "synthesis", "vision"],
        strengthTier: "strong",
      },
    });

    const trackedGroup = {
      ...baseGroup,
      healthCheck: async () => {
        healthChecks++;
        return true;
      },
    };

    const testRegistry = new ProviderRegistry().registerGroup(trackedGroup, [
      { model: "model-fast" },
      {
        model: "model-pro",
        capabilities: {
          canPlan: true,
          maxConcurrency: 1,
          supportsVision: undefined,
        },
      },
      { model: "model-mini", capabilities: { maxConcurrency: 4 } },
    ]);

    const entries = await testRegistry.listAll();
    expect(healthChecks).toBe(1);
    expect(entries.length).toBe(3);

    const pro = entries.find((e) => e.id === "demo:model-pro");
    expect(pro?.capabilities.supportsVision).toBe(true);
    expect(pro?.capabilities.canPlan).toBe(true);
    expect(pro?.capabilities.maxConcurrency).toBe(1);

    const groupSummary = await testRegistry.getGroupSummary("demo");
    expect(groupSummary?.registeredModels).toEqual([
      "model-fast",
      "model-pro",
      "model-mini",
    ]);
    expect(groupSummary?.discoveredModels).toEqual(["model-fast", "model-pro"]);
  });
});

describe("SessionMapper and SQLite persistence round-trip", () => {
  test("maps snake_case rows to camelCase and handles malformed JSON gracefully", () => {
    const mapped = SessionMapper.toDomain({
      id: "s-1",
      user_goal: "Explain repo",
      repo_path: "/tmp/repo",
      strategy: "single-worker",
      status: "completed",
      plan_json: "{malformed-json",
      result_json: JSON.stringify({
        sessionId: "s-1",
        strategy: "single-worker",
        success: true,
        results: {},
        durationMs: 420,
      }),
      error_message: null,
      duration_ms: 420,
      created_at: 1000,
      updated_at: 1010,
    });

    expect(mapped.userGoal).toBe("Explain repo");
    expect(mapped.plan).toBeNull();
    expect(mapped.result).toEqual({
      sessionId: "s-1",
      strategy: "single-worker",
      success: true,
      results: {},
      durationMs: 420,
    });
    expect(mapped.durationMs).toBe(420);
  });

  test("persists, reads via HTTP route in camelCase, and deletes a session cleanly", async () => {
    const sessionId = `test-session-${crypto.randomUUID()}`;

    try {
      sessionsRepo.createSession(sessionId, "Test SQLite roundtrip", "/tmp/r");
      sessionsRepo.setRoute(sessionId, "full-dag");
      sessionsRepo.setPlan(sessionId, {
        goalSummary: "Test plan",
        subtasks: [
          {
            id: "sub-1",
            title: "Sub 1",
            kind: "implement",
            mode: "write",
            instruction: "Do work",
            targetFiles: [],
            dependsOn: [],
            recommendedWorker: "codex:gpt-6.2-sol",
            complexity: "low",
          },
        ],
      });
      sessionsRepo.startSubtask(sessionId, "sub-1", "Sub 1", "codex:gpt-6.2-sol");
      sessionsRepo.appendSubtaskLog(sessionId, "sub-1", "chunk-1\n");
      sessionsRepo.completeSubtask(sessionId, "sub-1", {
        success: true,
        summary: "Done",
        group: "codex",
        model: "gpt-6.2-sol",
        durationMs: 90,
      });
      sessionsRepo.completeSession(sessionId, { ok: true }, 100, "completed");

      const getRes = await sessionsRoutes.request(`/${sessionId}`);
      expect(getRes.status).toBe(200);
      const body = (await getRes.json()) as {
        session: {
          id: string;
          userGoal: string;
          plan: { goalSummary: string };
          result: { ok: boolean };
        };
        subtasks: Array<{ taskId: string; logs: string; status: string }>;
      };

      expect(body.session.id).toBe(sessionId);
      expect(body.session.userGoal).toBe("Test SQLite roundtrip");
      expect(body.session.plan.goalSummary).toBe("Test plan");
      expect(body.session.result.ok).toBe(true);
      expect(body.subtasks[0]?.taskId).toBe("sub-1");
      expect(body.subtasks[0]?.logs).toBe("chunk-1\n");
      expect(body.subtasks[0]?.status).toBe("completed");

      const delRes = await sessionsRoutes.request(`/${sessionId}`, {
        method: "DELETE",
      });
      expect(delRes.status).toBe(200);

      const afterDel = await sessionsRoutes.request(`/${sessionId}`);
      expect(afterDel.status).toBe(404);
    } finally {
      sessionsRepo.deleteSession(sessionId);
    }
  });
});

describe("HTTP routes validation and error boundaries", () => {
  test("returns 400 on malformed JSON and Zod validation errors in orchestrateRoutes", async () => {
    const badJson = await orchestrateRoutes.request("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-valid-json",
    });
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ error: "Invalid JSON body" });

    const missingFields = await orchestrateRoutes.request("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(missingFields.status).toBe(400);
    const body = (await missingFields.json()) as {
      error: { properties?: Record<string, unknown> };
    };
    expect(body.error.properties).toBeDefined();
  });

  test("returns 404 for unknown provider group and unknown session", async () => {
    const unknownGroup = await providersRoutes.request("/groups/does-not-exist");
    expect(unknownGroup.status).toBe(404);

    const unknownSession = await sessionsRoutes.request("/does-not-exist");
    expect(unknownSession.status).toBe(404);

    const deleteUnknown = await sessionsRoutes.request("/does-not-exist", {
      method: "DELETE",
    });
    expect(deleteUnknown.status).toBe(404);
  });
});

describe("Token usage parsing and aggregation", () => {
  test("parses codex stderr token count, agy json envelope, and aggregates totals", () => {
    const codexUsage = parseCodexUsage(
      "hook: Stop Completed\ntokens used\n20,306\n",
    );
    expect(codexUsage).toEqual({ totalTokens: 20306 });

    const agyUsage = parseAgyUsage(
      JSON.stringify({
        status: "SUCCESS",
        usage: {
          input_tokens: 13669,
          output_tokens: 1190,
          thinking_tokens: 682,
          cache_read_tokens: 8756,
          total_tokens: 14859,
        },
      }),
    );
    expect(agyUsage).toEqual({
      inputTokens: 13669,
      outputTokens: 1190,
      cachedInputTokens: 8756,
      thinkingTokens: 682,
      totalTokens: 14859,
    });

    const total = sumTokenUsage([codexUsage, agyUsage, undefined]);
    expect(total).toEqual({
      inputTokens: 13669,
      outputTokens: 1190,
      cachedInputTokens: 8756,
      thinkingTokens: 682,
      totalTokens: 35165,
    });
  });
});
