import type { ProviderRole, StrengthTier } from "@orchestrator/shared";

export type ScoringTaskKind = "implement" | "audit" | "synthesis" | "plan";
export type TaskComplexity = "low" | "medium" | "high";

export interface WorkerScoringCandidate {
  id: string;
  kind?: "api" | "cli";
  capabilities: {
    roles: readonly string[];
    costTier: string;
    editsFilesNatively: boolean;
    supportsVision?: boolean;
    strengthTier: StrengthTier | string;
    priority?: number;
  };
}

export interface WorkerScoringContext {
  taskKind: ScoringTaskKind;
  complexity: TaskComplexity;
  requiresVision?: boolean;
}

const STRENGTH_SCORE: Record<string, number> = {
  fast: 1,
  balanced: 2,
  strong: 3,
};

const COST_SCORE: Record<string, number> = {
  free: 0,
  subscription: 1,
  paid: 2,
};

export function requiredRolesForKind(taskKind: ScoringTaskKind): ProviderRole[] {
  if (taskKind === "synthesis") return ["synthesis", "reasoning", "audit"];
  if (taskKind === "audit") return ["audit", "reasoning", "synthesis"];
  if (taskKind === "plan") return ["reasoning", "audit", "synthesis"];
  return ["code"];
}

export function workerMatchesRoles(
  worker: WorkerScoringCandidate,
  required: readonly ProviderRole[],
): boolean {
  if (worker.capabilities.roles.length === 0) return true;
  return required.some((role) => worker.capabilities.roles.includes(role));
}

export function scoreWorker(
  worker: WorkerScoringCandidate,
  ctx: WorkerScoringContext,
): number {
  const required = requiredRolesForKind(ctx.taskKind);
  const primaryRole = required[0];
  let score = 0;

  if (
    primaryRole &&
    worker.capabilities.roles.length === 1 &&
    worker.capabilities.roles[0] === primaryRole
  ) {
    score += 50;
  } else if (primaryRole && worker.capabilities.roles.includes(primaryRole)) {
    score += 40;
  } else if (workerMatchesRoles(worker, required)) {
    score += 20;
  }

  if (ctx.requiresVision && worker.capabilities.supportsVision) {
    score += 30;
  }

  const strength = STRENGTH_SCORE[worker.capabilities.strengthTier] ?? 2;
  const cost = COST_SCORE[worker.capabilities.costTier] ?? 1;
  const isReadOnlyAnalysis =
    ctx.taskKind === "synthesis" || ctx.taskKind === "audit";

  if (isReadOnlyAnalysis) {
    score += (2 - cost) * 20;
    score += strength * 12;
    if (worker.kind === "api") {
      score += 10;
    }
  } else if (ctx.complexity === "high") {
    score += strength * 15;
    if (worker.kind === "cli" || worker.capabilities.editsFilesNatively) {
      score += 15;
    }
  } else {
    score += (2 - cost) * 25;
    score += strength * (ctx.taskKind === "plan" ? 12 : 6);
  }

  score += worker.capabilities.priority ?? 0;

  return score;
}

export function rankWorkers<T extends WorkerScoringCandidate>(
  workers: readonly T[],
  ctx: WorkerScoringContext,
): T[] {
  return [...workers].sort((a, b) => scoreWorker(b, ctx) - scoreWorker(a, ctx));
}

export function selectBestWorker<T extends WorkerScoringCandidate>(
  workers: readonly T[],
  ctx: WorkerScoringContext,
): T | undefined {
  if (workers.length === 0) return undefined;
  const required = requiredRolesForKind(ctx.taskKind);
  const matched = workers.filter((w) => workerMatchesRoles(w, required));
  const pool = matched.length > 0 ? matched : workers;
  return rankWorkers(pool, ctx)[0];
}
