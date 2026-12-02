import {
  ExecutionPlanSchema,
  type ExecutionPlan,
  type ProviderRole,
  type StrengthTier,
  type Subtask,
} from "@orchestrator/shared";
import { registry, type ProviderEntrySummary } from "../providers/registry";
import { loadPrompt } from "../../prompts/loader";
import { MODEL_DEFAULTS } from "../../config/models";
import type {
  PlanRequest,
  PlanResult,
} from "../orchestrator/orchestrator.ports";

export type { PlanRequest, PlanResult };

const STRENGTH_SCORE: Record<StrengthTier, number> = {
  fast: 1,
  balanced: 2,
  strong: 3,
};

const COST_SCORE = {
  free: 0,
  subscription: 1,
  paid: 2,
} as const;

function requiredRolesForSubtask(task: Subtask): ProviderRole[] {
  if (task.kind === "synthesis") return ["synthesis", "reasoning", "audit"];
  if (task.kind === "audit") return ["audit", "reasoning", "synthesis"];
  return ["code"];
}

function workerMatchesRoles(
  worker: ProviderEntrySummary,
  required: ProviderRole[],
): boolean {
  if (worker.capabilities.roles.length === 0) return true;
  return required.some((role) => worker.capabilities.roles.includes(role));
}

function scoreWorkerForSubtask(
  worker: ProviderEntrySummary,
  task: Subtask,
  required: ProviderRole[],
): number {
  let score = 0;
  const primaryRole = required[0];
  if (primaryRole && worker.capabilities.roles.includes(primaryRole)) {
    score += 40;
  } else if (workerMatchesRoles(worker, required)) {
    score += 20;
  }

  const strength = STRENGTH_SCORE[worker.capabilities.strengthTier];
  const cost = COST_SCORE[worker.capabilities.costTier];

  if (task.complexity === "high") {
    score += strength * 15;
    if (worker.kind === "cli") score += 10;
  } else {
    score += (2 - cost) * 20;
    if (task.kind === "synthesis" || task.kind === "audit") {
      score += strength * 12;
    } else {
      score += (4 - strength) * 4;
    }
  }

  return score;
}

function normalizeRepoRelPath(filePath: string): string {
  return filePath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

export function resolvePlanTargetFiles(
  plan: ExecutionPlan,
  repoFiles: string[],
): ExecutionPlan {
  const normalizedRepoFiles = repoFiles
    .map(normalizeRepoRelPath)
    .filter(Boolean);
  const repoSet = new Set(normalizedRepoFiles);

  const resolveSingle = (rawPath: string): string => {
    const normalized = normalizeRepoRelPath(rawPath);
    if (!normalized || repoSet.has(normalized)) return normalized;
    const suffix = `/${normalized}`;
    const matches = normalizedRepoFiles.filter((file) => file.endsWith(suffix));
    if (matches.length === 1) {
      return matches[0]!;
    }
    return normalized;
  };

  return {
    ...plan,
    subtasks: plan.subtasks.map((task) => ({
      ...task,
      targetFiles: [
        ...new Set(task.targetFiles.map(resolveSingle).filter(Boolean)),
      ],
    })),
  };
}

function hasPathBetween(
  fromId: string,
  targetId: string,
  depsById: Map<string, Set<string>>,
): boolean {
  const visited = new Set<string>();
  const stack = [...(depsById.get(fromId) ?? [])];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === targetId) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const next of depsById.get(curr) ?? []) {
      stack.push(next);
    }
  }
  return false;
}

export function serializeWriteConflicts(plan: ExecutionPlan): ExecutionPlan {
  const depsById = new Map<string, Set<string>>(
    plan.subtasks.map((t) => [t.id, new Set(t.dependsOn)]),
  );
  const lastWriterByFile = new Map<string, string>();

  const subtasks = plan.subtasks.map((task) => {
    if (task.mode !== "write" || task.targetFiles.length === 0) {
      return task;
    }
    const taskDeps = depsById.get(task.id)!;
    for (const rawFile of task.targetFiles) {
      const file = normalizeRepoRelPath(rawFile);
      if (!file) continue;
      const prevWriterId = lastWriterByFile.get(file);
      if (
        prevWriterId &&
        prevWriterId !== task.id &&
        !hasPathBetween(task.id, prevWriterId, depsById) &&
        !hasPathBetween(prevWriterId, task.id, depsById)
      ) {
        taskDeps.add(prevWriterId);
      }
      lastWriterByFile.set(file, task.id);
    }
    return {
      ...task,
      dependsOn: [...taskDeps],
    };
  });

  return {
    ...plan,
    subtasks,
  };
}

export function normalizePlanSubtasks(
  plan: ExecutionPlan,
  availableWorkers: ProviderEntrySummary[],
): ExecutionPlan {
  const byId = new Map(availableWorkers.map((w) => [w.id, w]));

  const subtasks = plan.subtasks.map((task): Subtask => {
    const mode =
      task.kind === "audit" || task.kind === "synthesis"
        ? "read-only"
        : task.mode;
    const normalizedTask: Subtask = { ...task, mode };
    const required = requiredRolesForSubtask(normalizedTask);
    const current = byId.get(normalizedTask.recommendedWorker);

    if (current && workerMatchesRoles(current, required)) {
      return normalizedTask;
    }

    const roleCandidates = availableWorkers.filter((w) =>
      workerMatchesRoles(w, required),
    );
    const pool = roleCandidates.length > 0 ? roleCandidates : availableWorkers;
    const best = [...pool].sort(
      (a, b) =>
        scoreWorkerForSubtask(b, normalizedTask, required) -
        scoreWorkerForSubtask(a, normalizedTask, required),
    )[0];

    if (!best) return normalizedTask;

    return {
      ...normalizedTask,
      recommendedWorker: best.id,
    };
  });

  return {
    ...plan,
    subtasks,
  };
}

export function validateExecutionDag(plan: ExecutionPlan): void {
  const ids = new Set<string>();
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const task of plan.subtasks) {
    if (ids.has(task.id)) {
      throw new Error(`Invalid DAG: Duplicate subtask ID "${task.id}"`);
    }
    ids.add(task.id);
    inDegree.set(task.id, 0);
    dependents.set(task.id, []);
  }

  for (const task of plan.subtasks) {
    for (const dep of task.dependsOn) {
      if (!ids.has(dep)) {
        throw new Error(
          `Invalid DAG: Subtask "${task.id}" depends on non-existent task "${dep}"`,
        );
      }
      if (dep === task.id) {
        throw new Error(
          `Invalid DAG: Subtask "${task.id}" depends on itself`,
        );
      }
      dependents.get(dep)?.push(task.id);
      inDegree.set(task.id, (inDegree.get(task.id) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [id, degree] of inDegree.entries()) {
    if (degree === 0) queue.push(id);
  }

  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visited++;
    for (const next of dependents.get(current) ?? []) {
      const remaining = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }

  if (visited !== plan.subtasks.length) {
    throw new Error(
      "Invalid DAG: Circular dependency detected among subtasks.",
    );
  }
}

export function selectPlannerId(
  availablePlanners: ProviderEntrySummary[],
  complexity: "low" | "medium" | "high" = "medium",
  preferredId?: string,
  defaultId?: string,
): string | undefined {
  const candidates = availablePlanners.filter(
    (p) => p.available && p.capabilities.canPlan,
  );
  if (candidates.length === 0) return preferredId ?? defaultId;

  if (preferredId && candidates.some((p) => p.id === preferredId)) {
    return preferredId;
  }

  const scorePlanner = (p: ProviderEntrySummary): number => {
    const strength = STRENGTH_SCORE[p.capabilities.strengthTier];
    const cost = COST_SCORE[p.capabilities.costTier];
    if (complexity === "high") {
      return strength * 25 + (p.kind === "cli" ? 20 : 0) + (2 - cost) * 3;
    }
    return (2 - cost) * 25 + (p.kind === "api" ? 15 : 0) + strength * 12;
  };

  const best = [...candidates].sort((a, b) => scorePlanner(b) - scorePlanner(a))[0];
  return best?.id ?? defaultId;
}

const IGNORED_TREE_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".next",
  "target",
  "__pycache__",
  ".venv",
  "venv",
]);

const IGNORED_TREE_FILES = new Set([
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
]);

function shouldIncludeRepoFile(rawPath: string): boolean {
  const normalized = normalizeRepoRelPath(rawPath);
  if (!normalized) return false;
  const segments = normalized.split("/");
  if (segments.some((seg) => IGNORED_TREE_SEGMENTS.has(seg))) return false;
  const fileName = segments[segments.length - 1] ?? "";
  if (IGNORED_TREE_FILES.has(fileName)) return false;
  if (
    fileName.endsWith(".db") ||
    fileName.endsWith(".sqlite") ||
    fileName.endsWith(".sqlite3")
  ) {
    return false;
  }
  return true;
}

export class TaskPlanner {
  private async scanRepoTree(repoPath: string): Promise<string[]> {
    const proc = Bun.spawn(
      ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
      {
        cwd: repoPath,
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const out = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;

    if (exitCode === 0 && out.trim()) {
      return out
        .trim()
        .split("\n")
        .map(normalizeRepoRelPath)
        .filter(shouldIncludeRepoFile)
        .slice(0, 300);
    }

    const glob = new Bun.Glob("**/*");
    const files: string[] = [];
    for await (const file of glob.scan({ cwd: repoPath })) {
      const normalized = normalizeRepoRelPath(file);
      if (shouldIncludeRepoFile(normalized)) {
        files.push(normalized);
      }
      if (files.length >= 300) break;
    }
    return files;
  }

  async createPlan(req: PlanRequest): Promise<PlanResult> {
    if (req.signal?.aborted) {
      throw new Error("Planning aborted.");
    }

    const [repoFiles, allProviders] = await Promise.all([
      this.scanRepoTree(req.repoPath),
      registry.listAll(),
    ]);

    const selectedPlannerId = selectPlannerId(
      allProviders,
      req.complexity,
      req.orchestratorId,
      MODEL_DEFAULTS.plannerId,
    );

    const orchestrators = registry.getOrchestrators();
    const orchestrator =
      (selectedPlannerId ? registry.get(selectedPlannerId) : undefined) ??
      registry.get(MODEL_DEFAULTS.plannerId) ??
      orchestrators[0];

    if (
      !orchestrator ||
      !("generateStructured" in orchestrator) ||
      typeof orchestrator.generateStructured !== "function"
    ) {
      throw new Error("No OrchestratorAgent available in registry.");
    }

    const availableWorkers = allProviders.filter(
      (p) => p.available && p.capabilities.canWork,
    );

    if (availableWorkers.length === 0) {
      throw new Error(
        "No available WorkerAgents found (check API keys or CLI binaries).",
      );
    }

    const workerCatalog = availableWorkers
      .map(
        (w) =>
          `- "${w.id}" (group: ${w.group}, model: ${w.model}, kind: ${w.kind}, roles: [${w.capabilities.roles.join(", ") || "general"}], strength: ${w.capabilities.strengthTier}, nativeEdits: ${w.capabilities.editsFilesNatively}, vision: ${w.capabilities.supportsVision}, tier: ${w.capabilities.costTier})`,
      )
      .join("\n");

    const systemPrompt = await loadPrompt("planner");

    const conversationBlock = req.conversationContext?.trim()
      ? `${req.conversationContext}\n\n`
      : "";

    const userPrompt = `
${conversationBlock}      User Goal:
      ${req.userGoal}

      Available Workers:
      ${workerCatalog}

      Repository File Tree (${repoFiles.length} files):
      ${repoFiles.join("\n") || "(empty repository)"}
    `;

    const { data: rawPlan, usage } = await orchestrator.generateStructured({
      systemPrompt,
      userPrompt,
      schema: ExecutionPlanSchema,
      signal: req.signal,
      onProgress: req.onProgress,
    });

    validateExecutionDag(rawPlan);
    const plan = serializeWriteConflicts(
      normalizePlanSubtasks(
        resolvePlanTargetFiles(rawPlan, repoFiles),
        availableWorkers,
      ),
    );
    validateExecutionDag(plan);
    return {
      ...plan,
      group: orchestrator.group,
      model: orchestrator.model,
      usage,
    };
  }
}
