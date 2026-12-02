import type { ExecutionPlan } from "@orchestrator/shared";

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
