import { describe, expect, test } from "bun:test";
import type { SessionTurn } from "@orchestrator/shared";
import {
  buildConversationContext,
  extractTurnOutcome,
  prependConversationContext,
} from "./conversation-context";

function makeTurn(overrides: Partial<SessionTurn>): SessionTurn {
  return {
    id: "turn-1",
    sessionId: "sess-1",
    turnIndex: 1,
    userGoal: "Audit architecture",
    strategy: "direct-answer",
    status: "completed",
    plan: null,
    result: {
      sessionId: "sess-1",
      strategy: "direct-answer",
      success: true,
      answer: "Architecture looks clean.",
      group: "odu",
      model: "gemma-4-31b",
      durationMs: 120,
    },
    errorMessage: null,
    durationMs: 120,
    createdAt: 1000,
    updatedAt: 1001,
    subtasks: [],
    ...overrides,
  };
}

describe("conversation-context", () => {
  test("returns undefined when no finished turns exist", () => {
    expect(buildConversationContext([], "planner")).toBeUndefined();
    expect(
      buildConversationContext([makeTurn({ status: "running" })], "router"),
    ).toBeUndefined();
  });

  test("prefers synthesis output and preserves changedFiles for DAG turns", () => {
    const turn = makeTurn({
      strategy: "full-dag",
      plan: {
        goalSummary: "Audit repo",
        subtasks: [
          {
            id: "audit-1",
            title: "Audit API",
            kind: "audit",
            mode: "read-only",
            instruction: "Inspect API",
            targetFiles: ["server/src/index.ts"],
            dependsOn: [],
            recommendedWorker: "odu:gpt-oss-120b",
            complexity: "medium",
          },
          {
            id: "synth-1",
            title: "Consolidate",
            kind: "synthesis",
            mode: "read-only",
            instruction: "Summarize",
            targetFiles: [],
            dependsOn: ["audit-1"],
            recommendedWorker: "odu:gpt-oss-120b",
            complexity: "medium",
          },
        ],
      },
      result: {
        sessionId: "sess-1",
        strategy: "full-dag",
        success: true,
        changedFiles: ["server/src/index.ts"],
        durationMs: 500,
        results: {
          "audit-1": {
            success: true,
            summary: "Raw worker output",
            group: "odu",
            model: "gpt-oss-120b",
            durationMs: 200,
          },
          "synth-1": {
            success: true,
            summary: "Consolidated report with 2 findings.",
            group: "odu",
            model: "gpt-oss-120b",
            durationMs: 250,
          },
        },
      },
    });

    const outcome = extractTurnOutcome(turn);
    expect(outcome.summary).toBe("Consolidated report with 2 findings.");
    expect(outcome.changedFiles).toEqual(["server/src/index.ts"]);
  });

  test("prefers dynamic synthesis-final output when plan has no synthesis subtask", () => {
    const turn = makeTurn({
      strategy: "full-dag",
      plan: {
        goalSummary: "Implement auth",
        subtasks: [
          {
            id: "impl-1",
            title: "Implement auth",
            kind: "implement",
            mode: "write",
            instruction: "Add auth",
            targetFiles: ["server/src/auth.ts"],
            dependsOn: [],
            recommendedWorker: "odu:qwen3-coder-next",
            complexity: "medium",
          },
        ],
      },
      result: {
        sessionId: "sess-1",
        strategy: "full-dag",
        success: true,
        changedFiles: ["server/src/auth.ts"],
        durationMs: 600,
        results: {
          "impl-1": {
            success: true,
            summary: "Edited auth.ts",
            group: "odu",
            model: "qwen3-coder-next",
            durationMs: 200,
          },
          "verify-pass-1": {
            success: true,
            summary: "PASS tsc",
            group: "system",
            model: "verify-suite",
            durationMs: 100,
          },
          "synthesis-final": {
            success: true,
            summary: "Final verified auth implementation summary.",
            group: "odu",
            model: "gpt-oss-120b",
            durationMs: 180,
          },
        },
      },
    });

    const outcome = extractTurnOutcome(turn);
    expect(outcome.summary).toBe("Final verified auth implementation summary.");
    expect(outcome.changedFiles).toEqual(["server/src/auth.ts"]);
  });

  test("enforces router budget and preserves chronological order", () => {
    const turns: SessionTurn[] = Array.from({ length: 6 }, (_, idx) =>
      makeTurn({
        id: `turn-${idx + 1}`,
        turnIndex: idx + 1,
        userGoal: `Question ${idx + 1}`,
        result: {
          sessionId: "sess-1",
          strategy: "direct-answer",
          success: true,
          answer: `Answer ${idx + 1}: ${"x".repeat(2500)}`,
          group: "odu",
          model: "gemma-4-31b",
          durationMs: 100,
        },
      }),
    );

    const routerContext = buildConversationContext(turns, "router");
    expect(routerContext).toBeDefined();
    expect(routerContext!.length).toBeLessThanOrEqual(2_100);
    expect(routerContext).toContain("### Turn 6");
    expect(routerContext).not.toContain("### Turn 1");

    const turn5Pos = routerContext!.indexOf("### Turn 5");
    const turn6Pos = routerContext!.indexOf("### Turn 6");
    if (turn5Pos !== -1) {
      expect(turn5Pos).toBeLessThan(turn6Pos);
    }
  });

  test("prepends conversation context cleanly", () => {
    expect(prependConversationContext("Fix bug", undefined)).toBe("Fix bug");
    const combined = prependConversationContext(
      "Implement item 1",
      "[Conversation History]\nTurn 1\n[End Conversation History]",
    );
    expect(combined).toContain("[Conversation History]");
    expect(combined).toContain("[Current User Request]\nImplement item 1");
  });
});
