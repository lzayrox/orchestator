import type {
  ExecutionNode,
  ExecutionPlan,
  ProgressLogEntry,
  Subtask,
  TokenUsage,
} from "@orchestrator/shared";
import type { SpanKind, SpanStatus, TraceSpan } from "@/types/trace";

export function executionNodeToSpan(node: ExecutionNode): TraceSpan {
  return {
    id: node.id,
    parentId: node.parentNodeId,
    depth: node.depth,
    orderIndex: node.orderIndex,
    kind: node.kind,
    title: node.title,
    subtitle: node.subtitle ?? undefined,
    group: node.group ?? undefined,
    model: node.model ?? undefined,
    status: node.status,
    offsetMs: node.offsetMs,
    durationMs: node.durationMs,
    usage: node.usage ?? undefined,
    dependsOn: node.dependsOn,
    targetFiles: node.targetFiles,
    input: node.input ?? null,
    output: node.output ?? null,
    logEntries: node.logEntries,
    error: node.error ?? undefined,
    raw: node,
  };
}

export function getChildCountMap(spans: TraceSpan[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const span of spans) {
    if (span.parentId) {
      counts.set(span.parentId, (counts.get(span.parentId) ?? 0) + 1);
    }
  }
  return counts;
}

export function flattenVisibleTree(
  spans: TraceSpan[],
  collapsedIds: ReadonlySet<string>,
): TraceSpan[] {
  const byId = new Map(spans.map((s) => [s.id, s]));
  const isHidden = (span: TraceSpan): boolean => {
    let parentId = span.parentId ?? null;
    while (parentId) {
      if (collapsedIds.has(parentId)) {
        return true;
      }
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    return false;
  };
  return spans.filter((span) => !isHidden(span));
}

function resolveSubtaskSpanKind(taskId: string, planned?: Subtask): SpanKind {
  if (planned?.kind === "synthesis" || taskId.startsWith("synthesis-")) {
    return "synthesis";
  }
  if (taskId.startsWith("verify-")) return "verify";
  if (taskId.startsWith("repair-plan-")) return "plan";
  if (
    taskId.startsWith("stage:route:") ||
    taskId.startsWith("repair-route-")
  ) {
    return "route";
  }
  return "subtask";
}

export function splitWorkerId(workerId: string): {
  group?: string;
  model?: string;
} {
  const [group, ...modelParts] = workerId.split(":");
  if (!group || modelParts.length === 0) return {};
  return { group, model: modelParts.join(":") };
}

export interface DirectAnswerSpanParams {
  status: SpanStatus;
  offsetMs: number;
  durationMs: number | null;
  userGoal: string;
  group?: string;
  model?: string;
  usage?: TokenUsage;
  output?: unknown;
  error?: string;
  raw?: unknown;
}

export function buildDirectAnswerSpan(
  params: DirectAnswerSpanParams,
): TraceSpan {
  return {
    id: "stage:direct-answer",
    kind: "direct-answer",
    title: "Direct Answer",
    group: params.group,
    model: params.model,
    status: params.status,
    offsetMs: params.offsetMs,
    durationMs: params.durationMs,
    usage: params.usage,
    input: { userGoal: params.userGoal },
    output: params.output ?? null,
    error: params.error,
    raw: params.raw ?? null,
  };
}

export interface PlanSpanParams {
  plan: ExecutionPlan;
  subtitle?: string;
  group?: string;
  model?: string;
  offsetMs: number;
  durationMs: number;
  usage?: TokenUsage;
  userGoal: string;
  repoPath: string;
  plannerId?: string;
  raw?: unknown;
}

export function buildPlanSpan(params: PlanSpanParams): TraceSpan {
  const count = params.plan.subtasks.length;
  return {
    id: "stage:plan",
    kind: "plan",
    title: `Plan · ${count} ${count === 1 ? "subtask" : "subtasks"}`,
    subtitle: params.subtitle ?? params.plan.goalSummary,
    group: params.group,
    model: params.model,
    status: "completed",
    offsetMs: params.offsetMs,
    durationMs: params.durationMs,
    usage: params.usage,
    input:
      params.plannerId !== undefined
        ? {
            userGoal: params.userGoal,
            repoPath: params.repoPath,
            plannerId: params.plannerId,
          }
        : {
            userGoal: params.userGoal,
            repoPath: params.repoPath,
          },
    output: {
      goalSummary: params.plan.goalSummary,
      subtasks: params.plan.subtasks.map((s) => ({
        id: s.id,
        title: s.title,
        recommendedWorker: s.recommendedWorker,
        dependsOn: s.dependsOn,
        complexity: s.complexity,
      })),
    },
    raw: params.raw ?? params.plan,
  };
}

export interface SubtaskSpanParams {
  taskId: string;
  title: string;
  planned?: Subtask;
  group?: string;
  model?: string;
  status: SpanStatus;
  offsetMs: number;
  durationMs: number | null;
  usage?: TokenUsage;
  output?: unknown;
  logs?: string;
  logEntries?: ProgressLogEntry[];
  error?: string;
  raw?: unknown;
}

export function buildSubtaskSpan(params: SubtaskSpanParams): TraceSpan {
  const planned = params.planned;
  const fallbackWorker = planned
    ? splitWorkerId(planned.recommendedWorker)
    : {};

  return {
    id: `task:${params.taskId}`,
    kind: resolveSubtaskSpanKind(params.taskId, planned),
    title: params.title,
    subtitle: params.taskId,
    group: params.group ?? fallbackWorker.group,
    model: params.model ?? fallbackWorker.model,
    status: params.status,
    offsetMs: params.offsetMs,
    durationMs: params.durationMs,
    usage: params.usage,
    dependsOn: planned?.dependsOn,
    targetFiles: planned?.targetFiles,
    input: planned
      ? {
          taskId: planned.id,
          instruction: planned.instruction,
          targetFiles: planned.targetFiles,
          dependsOn: planned.dependsOn,
          recommendedWorker: planned.recommendedWorker,
          complexity: planned.complexity,
        }
      : { taskId: params.taskId },
    output: params.output ?? null,
    logs: params.logs,
    logEntries: params.logEntries,
    error: params.error,
    raw: params.raw ?? planned ?? null,
  };
}

export function upsertSpan(
  spans: TraceSpan[],
  nextSpan: TraceSpan,
): TraceSpan[] {
  const index = spans.findIndex((s) => s.id === nextSpan.id);
  if (index === -1) {
    if (nextSpan.kind !== "synthesis") {
      const pendingSynthIndex = spans.findIndex(
        (s) => s.kind === "synthesis" && s.status === "pending",
      );
      if (pendingSynthIndex !== -1) {
        return [
          ...spans.slice(0, pendingSynthIndex),
          nextSpan,
          ...spans.slice(pendingSynthIndex),
        ];
      }
    }
    return [...spans, nextSpan];
  }
  const copy = [...spans];
  const existing = copy[index]!;
  copy[index] = {
    ...nextSpan,
    logs: nextSpan.logs ?? existing.logs,
    logEntries: nextSpan.logEntries ?? existing.logEntries,
  };
  return copy;
}

export function updateSpan(
  spans: TraceSpan[],
  id: string,
  updater: (span: TraceSpan) => TraceSpan,
): TraceSpan[] {
  return spans.map((s) => (s.id === id ? updater(s) : s));
}

export function failRunningSpans(
  spans: TraceSpan[],
  elapsedMs: number,
  errorMessage: string,
): TraceSpan[] {
  return spans.map((s) =>
    s.status === "running"
      ? {
          ...s,
          status: "failed",
          durationMs: Math.max(0, elapsedMs - s.offsetMs),
          error: errorMessage,
        }
      : s,
  );
}
