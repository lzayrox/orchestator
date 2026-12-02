import { describe, expect, test } from "bun:test";
import type { ExecutionPlan, Subtask } from "@orchestrator/shared";
import { validateExecutionDag } from "./dag-validator";
import {
  normalizePlanSubtasks,
  rankPlannerIds,
  selectPlannerId,
} from "./plan-normalizer";
import type { ProviderEntrySummary } from "../../providers/domain/provider-registry.port";

function makeTask(
  id: string,
  dependsOn: string[] = [],
  overrides: Partial<Subtask> = {},
): Subtask {
  return {
    id,
    title: id,
    kind: "implement",
    mode: "write",
    instruction: `execute ${id}`,
    targetFiles: [],
    dependsOn,
    recommendedWorker: "odu:gemma-4-31b",
    complexity: "low",
    ...overrides,
  };
}

describe("validateExecutionDag (Kahn topological validation)", () => {
  test("accepts a valid diamond DAG", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Diamond",
      subtasks: [
        makeTask("a"),
        makeTask("b", ["a"]),
        makeTask("c", ["a"]),
        makeTask("d", ["b", "c"]),
      ],
    };

    expect(() => validateExecutionDag(plan)).not.toThrow();
  });

  test("rejects indirect multi-node cycles (A -> B -> C -> A)", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Cycle",
      subtasks: [
        makeTask("a", ["c"]),
        makeTask("b", ["a"]),
        makeTask("c", ["b"]),
      ],
    };

    expect(() => validateExecutionDag(plan)).toThrow(/Circular dependency/);
  });

  test("rejects self-dependencies", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Self loop",
      subtasks: [makeTask("a", ["a"])],
    };

    expect(() => validateExecutionDag(plan)).toThrow(/depends on itself/);
  });

  test("rejects missing upstream dependency IDs", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Missing dep",
      subtasks: [makeTask("a", ["ghost-task"])],
    };

    expect(() => validateExecutionDag(plan)).toThrow(/non-existent task/);
  });

  test("rejects duplicate subtask IDs", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Duplicates",
      subtasks: [makeTask("dup"), makeTask("dup")],
    };

    expect(() => validateExecutionDag(plan)).toThrow(/Duplicate subtask ID/);
  });
});

describe("normalizePlanSubtasks role-aware model routing", () => {
  const workers: ProviderEntrySummary[] = [
    {
      id: "odu:qwen3-coder-next",
      group: "odu",
      model: "qwen3-coder-next",
      kind: "api",
      available: true,
      capabilities: {
        canPlan: false,
        canWork: true,
        editsFilesNatively: false,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 4,
        roles: ["code"],
        strengthTier: "fast",
      },
    },
    {
      id: "odu:gemma-4-31b",
      group: "odu",
      model: "gemma-4-31b",
      kind: "api",
      available: true,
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
    },
    {
      id: "odu:gpt-oss-120b",
      group: "odu",
      model: "gpt-oss-120b",
      kind: "api",
      available: true,
      capabilities: {
        canPlan: true,
        canWork: true,
        editsFilesNatively: false,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 2,
        roles: ["audit", "reasoning", "synthesis"],
        strengthTier: "strong",
      },
    },
    {
      id: "codex:gpt-6.2-sol",
      group: "codex",
      model: "gpt-6.2-sol",
      kind: "cli",
      available: true,
      capabilities: {
        canPlan: false,
        canWork: true,
        editsFilesNatively: true,
        supportsVision: true,
        costTier: "subscription",
        maxConcurrency: 2,
        roles: ["code", "audit", "reasoning", "synthesis", "vision"],
        strengthTier: "strong",
      },
    },
  ];

  test("reassigns code-only worker on audit/synthesis to strongest free reasoning worker and enforces read-only", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Audit frontend",
      subtasks: [
        makeTask("audit-ui", [], {
          kind: "audit",
          mode: "write",
          recommendedWorker: "odu:qwen3-coder-next",
          complexity: "medium",
        }),
        makeTask("synth", ["audit-ui"], {
          kind: "synthesis",
          mode: "write",
          recommendedWorker: "odu:qwen3-coder-next",
          complexity: "medium",
        }),
        makeTask("fix-button", [], {
          kind: "implement",
          mode: "write",
          recommendedWorker: "odu:qwen3-coder-next",
          complexity: "low",
        }),
      ],
    };

    const normalized = normalizePlanSubtasks(plan, workers);

    expect(normalized.subtasks[0]?.recommendedWorker).toBe("odu:gpt-oss-120b");
    expect(normalized.subtasks[0]?.mode).toBe("read-only");
    expect(normalized.subtasks[1]?.recommendedWorker).toBe("odu:gpt-oss-120b");
    expect(normalized.subtasks[1]?.mode).toBe("read-only");
    expect(normalized.subtasks[2]?.recommendedWorker).toBe(
      "odu:qwen3-coder-next",
    );
    expect(normalized.subtasks[2]?.mode).toBe("write");
  });

  test("keeps valid role-compatible worker choices and escalates high-complexity unknown workers to CLI", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Mixed plan",
      subtasks: [
        makeTask("audit-css", [], {
          kind: "audit",
          mode: "read-only",
          recommendedWorker: "odu:gemma-4-31b",
          complexity: "low",
        }),
        makeTask("big-refactor", [], {
          kind: "implement",
          mode: "write",
          recommendedWorker: "unknown:model",
          complexity: "high",
        }),
      ],
    };

    const normalized = normalizePlanSubtasks(plan, workers);

    expect(normalized.subtasks[0]?.recommendedWorker).toBe("odu:gemma-4-31b");
    expect(normalized.subtasks[1]?.recommendedWorker).toBe("codex:gpt-6.2-sol");
  });
});

describe("selectPlannerId complexity-aware planner routing", () => {
  const planners: ProviderEntrySummary[] = [
    {
      id: "odu:gemma-4-31b",
      group: "odu",
      model: "gemma-4-31b",
      kind: "api",
      available: true,
      capabilities: {
        canPlan: true,
        canWork: true,
        editsFilesNatively: false,
        supportsVision: true,
        costTier: "free",
        maxConcurrency: 3,
        roles: ["audit", "synthesis"],
        strengthTier: "balanced",
      },
    },
    {
      id: "odu:gpt-oss-120b",
      group: "odu",
      model: "gpt-oss-120b",
      kind: "api",
      available: true,
      capabilities: {
        canPlan: true,
        canWork: true,
        editsFilesNatively: false,
        supportsVision: false,
        costTier: "free",
        maxConcurrency: 2,
        roles: ["audit", "reasoning", "synthesis"],
        strengthTier: "strong",
      },
    },
    {
      id: "agy:gemini-4-neon-high",
      group: "agy",
      model: "gemini-4-neon-high",
      kind: "cli",
      available: true,
      capabilities: {
        canPlan: true,
        canWork: true,
        editsFilesNatively: true,
        supportsVision: true,
        costTier: "subscription",
        maxConcurrency: 1,
        roles: ["code", "audit", "reasoning", "synthesis"],
        strengthTier: "strong",
      },
    },
  ];

  test("selects strong CLI planner for high complexity tasks", () => {
    expect(selectPlannerId(planners, "high")).toBe("agy:gemini-4-neon-high");
  });

  test("selects strongest free API planner for low and medium complexity tasks", () => {
    expect(selectPlannerId(planners, "medium")).toBe("odu:gpt-oss-120b");
    expect(selectPlannerId(planners, "low")).toBe("odu:gpt-oss-120b");
  });

  test("honors explicit manual override when available", () => {
    expect(selectPlannerId(planners, "high", "odu:gemma-4-31b")).toBe(
      "odu:gemma-4-31b",
    );
  });

  test("falls back to strongest available API planner when CLI planner is offline", () => {
    const apiOnly = planners.map((p) =>
      p.kind === "cli" ? { ...p, available: false } : p,
    );
    expect(selectPlannerId(apiOnly, "high")).toBe("odu:gpt-oss-120b");
  });

  test("ranks fallback planners behind preferred or primary CLI planner", () => {
    expect(rankPlannerIds(planners, "high")).toEqual([
      "agy:gemini-4-neon-high",
      "odu:gpt-oss-120b",
      "odu:gemma-4-31b",
    ]);
    expect(rankPlannerIds(planners, "high", "odu:gemma-4-31b")).toEqual([
      "odu:gemma-4-31b",
      "agy:gemini-4-neon-high",
      "odu:gpt-oss-120b",
    ]);
  });
});
