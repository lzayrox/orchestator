import { describe, expect, test } from "bun:test";
import { normalizeSingleWorkerChoice, type RoutableWorker } from "./routing-policy";

const workers: RoutableWorker[] = [
  {
    id: "odu:qwen3-coder-next",
    capabilities: {
      roles: ["code"],
      costTier: "free",
      editsFilesNatively: false,
      strengthTier: "fast",
    },
  },
  {
    id: "odu:gpt-oss-20b",
    capabilities: {
      roles: ["code", "audit", "reasoning", "synthesis"],
      costTier: "free",
      editsFilesNatively: false,
      strengthTier: "balanced",
    },
  },
  {
    id: "odu:gpt-oss-120b",
    capabilities: {
      roles: ["audit", "reasoning", "synthesis"],
      costTier: "free",
      editsFilesNatively: false,
      strengthTier: "strong",
    },
  },
  {
    id: "agy:gemini-4-hydrogen-medium",
    capabilities: {
      roles: ["code", "audit", "reasoning", "synthesis", "vision"],
      costTier: "subscription",
      editsFilesNatively: true,
      strengthTier: "strong",
    },
  },
];

describe("normalizeSingleWorkerChoice", () => {
  test("overrides subscription CLI worker to free coder for low and medium bugfix", () => {
    expect(
      normalizeSingleWorkerChoice(
        workers,
        "bugfix",
        "medium",
        "agy:gemini-4-hydrogen-medium",
      ),
    ).toBe("odu:qwen3-coder-next");

    expect(
      normalizeSingleWorkerChoice(
        workers,
        "feature",
        "low",
        "agy:gemini-4-hydrogen-medium",
      ),
    ).toBe("odu:qwen3-coder-next");
  });

  test("keeps subscription CLI worker for high complexity write tasks", () => {
    expect(
      normalizeSingleWorkerChoice(
        workers,
        "bugfix",
        "high",
        "agy:gemini-4-hydrogen-medium",
      ),
    ).toBe("agy:gemini-4-hydrogen-medium");
  });

  test("routes read-only question to strongest free audit worker when router picks code-only or subscription", () => {
    expect(
      normalizeSingleWorkerChoice(
        workers,
        "question",
        "medium",
        "odu:qwen3-coder-next",
      ),
    ).toBe("odu:gpt-oss-120b");

    expect(
      normalizeSingleWorkerChoice(
        workers,
        "question",
        "low",
        "agy:gemini-4-hydrogen-medium",
      ),
    ).toBe("odu:gpt-oss-120b");
  });
});
