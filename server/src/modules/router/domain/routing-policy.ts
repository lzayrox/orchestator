import { z } from "zod";
import type { RouteDecision } from "../../orchestrator/application/orchestrator.ports";
import {
  requiredRolesForKind,
  selectBestWorker,
  workerMatchesRoles,
  type WorkerScoringCandidate,
} from "../../providers/domain/worker-scoring";

export const RouteDecisionSchema = z.object({
  strategy: z.enum(["direct-answer", "single-worker", "full-dag"]),
  category: z.enum(["question", "bugfix", "feature", "refactor", "docs"]),
  complexity: z.enum(["low", "medium", "high"]).default("medium"),
  language: z.string().min(2).max(16).default("en"),
  recommendedWorker: z.string(),
  targetFiles: z.array(z.string()).default([]),
  reasoning: z.string(),
});

const REPO_REFERENCE_RE =
  /\b(this repo(sitory)?|this codebase|this project|in the repo(sitory)?|este repositorio|este repo|este proyecto|en el repo(sitorio)?|en el proyecto|en el c[oó]digo)\b/i;

export type RoutableWorker = WorkerScoringCandidate;

function selectFallbackWorker(
  workers: ReadonlyArray<RoutableWorker>,
  category: RouteDecision["category"],
  complexity: RouteDecision["complexity"],
): string {
  const taskKind = category === "question" ? "audit" : "implement";
  const best = selectBestWorker(workers, {
    taskKind,
    complexity: complexity ?? "medium",
  });
  return best?.id ?? workers[0]!.id;
}

export function normalizeSingleWorkerChoice(
  workers: ReadonlyArray<RoutableWorker>,
  category: RouteDecision["category"],
  complexity: RouteDecision["complexity"],
  recommendedWorker: string,
): string {
  if (workers.length === 0) return "";
  const chosen = workers.find((w) => w.id === recommendedWorker);
  const taskKind = category === "question" ? "audit" : "implement";
  const required = requiredRolesForKind(taskKind);

  if (!chosen || !workerMatchesRoles(chosen, required)) {
    return selectFallbackWorker(workers, category, complexity);
  }

  if (complexity !== "high" && chosen.capabilities.costTier !== "free") {
    const freeAlternative = selectFallbackWorker(workers, category, complexity);
    const altWorker = workers.find((w) => w.id === freeAlternative);
    if (altWorker && altWorker.capabilities.costTier === "free") {
      return altWorker.id;
    }
  }

  return chosen.id;
}

export function normalizeRouteDecision(
  decision: RouteDecision,
  userGoal: string,
  workers: ReadonlyArray<RoutableWorker>,
): RouteDecision {
  let effectiveStrategy = decision.strategy;
  if (
    effectiveStrategy === "direct-answer" &&
    REPO_REFERENCE_RE.test(userGoal) &&
    workers.length > 0
  ) {
    effectiveStrategy =
      decision.complexity === "low" ? "single-worker" : "full-dag";
  }

  if (effectiveStrategy !== "direct-answer" && workers.length === 0) {
    throw new Error("No available WorkerAgents found to handle this task.");
  }

  const resolvedWorker =
    effectiveStrategy === "single-worker"
      ? normalizeSingleWorkerChoice(
          workers,
          decision.category,
          decision.complexity,
          decision.recommendedWorker,
        )
      : "";

  if (effectiveStrategy === "single-worker") {
    return {
      ...decision,
      strategy: effectiveStrategy,
      recommendedWorker: resolvedWorker,
    };
  }

  return {
    ...decision,
    strategy: effectiveStrategy,
    recommendedWorker: "",
    targetFiles: [],
  };
}
