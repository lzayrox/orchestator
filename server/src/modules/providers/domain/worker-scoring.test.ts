import { describe, expect, test } from "bun:test";
import {
  scoreWorker,
  selectBestWorker,
  type WorkerScoringCandidate,
} from "./worker-scoring";

const catalog: WorkerScoringCandidate[] = [
  {
    id: "odu:qwen3-coder-next",
    kind: "api",
    capabilities: {
      roles: ["code"],
      costTier: "free",
      editsFilesNatively: false,
      supportsVision: false,
      strengthTier: "fast",
    },
  },
  {
    id: "odu:gpt-oss-20b",
    kind: "api",
    capabilities: {
      roles: ["code", "audit", "reasoning", "synthesis"],
      costTier: "free",
      editsFilesNatively: false,
      supportsVision: false,
      strengthTier: "balanced",
    },
  },
  {
    id: "odu:gpt-oss-120b",
    kind: "api",
    capabilities: {
      roles: ["audit", "reasoning", "synthesis"],
      costTier: "free",
      editsFilesNatively: false,
      supportsVision: false,
      strengthTier: "strong",
    },
  },
  {
    id: "odu:gemma-4-31b",
    kind: "api",
    capabilities: {
      roles: ["audit", "synthesis", "vision"],
      costTier: "free",
      editsFilesNatively: false,
      supportsVision: true,
      strengthTier: "balanced",
    },
  },
  {
    id: "codex:gpt-6.2-sol",
    kind: "cli",
    capabilities: {
      roles: ["code", "audit", "reasoning", "synthesis", "vision"],
      costTier: "subscription",
      editsFilesNatively: true,
      supportsVision: true,
      strengthTier: "strong",
    },
  },
];

describe("worker-scoring matrix", () => {
  test("selects free code specialist over balanced generalist for low/medium implement", () => {
    expect(
      selectBestWorker(catalog, { taskKind: "implement", complexity: "low" })?.id,
    ).toBe("odu:qwen3-coder-next");
    expect(
      selectBestWorker(catalog, { taskKind: "implement", complexity: "medium" })
        ?.id,
    ).toBe("odu:qwen3-coder-next");
  });

  test("escalates high-complexity implement to strong native CLI coder", () => {
    expect(
      selectBestWorker(catalog, { taskKind: "implement", complexity: "high" })
        ?.id,
    ).toBe("codex:gpt-6.2-sol");
  });

  test("always prefers strongest free API model for synthesis and audit regardless of complexity", () => {
    for (const complexity of ["low", "medium", "high"] as const) {
      expect(
        selectBestWorker(catalog, { taskKind: "synthesis", complexity })?.id,
      ).toBe("odu:gpt-oss-120b");
      expect(
        selectBestWorker(catalog, { taskKind: "audit", complexity })?.id,
      ).toBe("odu:gpt-oss-120b");
    }
  });

  test("prefers vision-capable free model when requiresVision is set for audit", () => {
    expect(
      selectBestWorker(catalog, {
        taskKind: "audit",
        complexity: "medium",
        requiresVision: true,
      })?.id,
    ).toBe("odu:gemma-4-31b");
  });

  test("applies explicit capabilities.priority override from config", () => {
    const withPriority = catalog.map((worker) =>
      worker.id === "odu:gpt-oss-20b"
        ? { ...worker, capabilities: { ...worker.capabilities, priority: 20 } }
        : worker,
    );
    expect(
      scoreWorker(withPriority[1]!, {
        taskKind: "implement",
        complexity: "medium",
      }),
    ).toBeGreaterThan(
      scoreWorker(withPriority[0]!, {
        taskKind: "implement",
        complexity: "medium",
      }),
    );
  });
});
