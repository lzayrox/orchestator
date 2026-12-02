import { describe, expect, it } from "bun:test";
import type { ExecutionPlan } from "@orchestrator/shared";
import { resolvePlanTargetFiles } from "./dag-validator";

describe("resolvePlanTargetFiles", () => {
  const repoFiles = [
    "server/src/modules/sessions/session.port.ts",
    "server/src/modules/providers/registry.ts",
    "server/src/index.ts",
    "web/src/index.ts",
  ];

  it("auto-corrects missing workspace prefixes when there is a unique suffix match", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Audit backend",
      subtasks: [
        {
          id: "audit-sessions",
          title: "Audit sessions",
          kind: "audit",
          mode: "read-only",
          instruction: "Inspect sessions",
          targetFiles: [
            "src/modules/sessions/session.port.ts",
            "./server/src/modules/providers/registry.ts",
          ],
          dependsOn: [],
          recommendedWorker: "api:fast",
          complexity: "low",
        },
      ],
    };

    const resolved = resolvePlanTargetFiles(plan, repoFiles);

    expect(resolved.subtasks[0]?.targetFiles).toEqual([
      "server/src/modules/sessions/session.port.ts",
      "server/src/modules/providers/registry.ts",
    ]);
  });

  it("keeps ambiguous or new file paths unchanged", () => {
    const plan: ExecutionPlan = {
      goalSummary: "Ambiguous and new files",
      subtasks: [
        {
          id: "task-1",
          title: "Task 1",
          kind: "implement",
          mode: "write",
          instruction: "Create file",
          targetFiles: ["src/index.ts", "server/src/new-feature.ts"],
          dependsOn: [],
          recommendedWorker: "api:fast",
          complexity: "low",
        },
      ],
    };

    const resolved = resolvePlanTargetFiles(plan, repoFiles);

    expect(resolved.subtasks[0]?.targetFiles).toEqual([
      "src/index.ts",
      "server/src/new-feature.ts",
    ]);
  });
});
