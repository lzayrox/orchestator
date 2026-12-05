import type { ExecutionPlan, Subtask } from "@orchestrator/shared";
import type { ProviderEntrySummary } from "../../providers/domain/provider-registry.port";
import {
  rankWorkers,
  requiredRolesForKind,
  selectBestWorker,
  workerMatchesRoles,
} from "../../providers/domain/worker-scoring";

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
    const required = requiredRolesForKind(normalizedTask.kind);
    const current = byId.get(normalizedTask.recommendedWorker);

    const isReadOnlyKind =
      normalizedTask.kind === "audit" || normalizedTask.kind === "synthesis";

    if (
      current &&
      workerMatchesRoles(current, required) &&
      (!isReadOnlyKind || current.capabilities.costTier === "free")
    ) {
      return normalizedTask;
    }

    const best = selectBestWorker(availableWorkers, {
      taskKind: normalizedTask.kind,
      complexity: normalizedTask.complexity,
    });

    if (!best) return normalizedTask;

    if (
      current &&
      workerMatchesRoles(current, required) &&
      best.capabilities.costTier !== "free"
    ) {
      return normalizedTask;
    }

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

export function rankPlannerIds(
  availablePlanners: ProviderEntrySummary[],
  complexity: "low" | "medium" | "high" = "medium",
  preferredId?: string,
  defaultId?: string,
): string[] {
  const candidates = availablePlanners.filter(
    (p) => p.available && p.capabilities.canPlan,
  );
  if (candidates.length === 0) {
    return [preferredId, defaultId].filter(
      (id): id is string => Boolean(id),
    );
  }

  const ranked = rankWorkers(candidates, {
    taskKind: "plan",
    complexity,
  }).map((p) => p.id);

  if (preferredId && ranked.includes(preferredId)) {
    return [preferredId, ...ranked.filter((id) => id !== preferredId)];
  }

  return ranked;
}

export function selectPlannerId(
  availablePlanners: ProviderEntrySummary[],
  complexity: "low" | "medium" | "high" = "medium",
  preferredId?: string,
  defaultId?: string,
): string | undefined {
  return (
    rankPlannerIds(availablePlanners, complexity, preferredId, defaultId)[0] ??
    defaultId
  );
}
