import type {
  DoneEvent,
  LogEntryType,
  ProgressLogEntry,
  SessionDetail,
} from "@orchestrator/shared";
import type { RunState, SpanStatus, TraceSpan } from "../types/workbench";

const LOG_PREFIX_RE = /^\[(THINK|TOOL|INFO|WARN|ERROR|OUTPUT)\]:\s*(.*)$/;

function parsePersistedLogs(rawLogs: string): ProgressLogEntry[] {
  if (!rawLogs.trim()) return [];
  const entries: ProgressLogEntry[] = [];
  for (const line of rawLogs.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = LOG_PREFIX_RE.exec(trimmed);
    if (match?.[1] && match[2] !== undefined) {
      entries.push({
        type: match[1].toLowerCase() as LogEntryType,
        text: match[2],
      });
    } else {
      entries.push({
        type: "info",
        text: trimmed,
      });
    }
  }
  return entries;
}

function splitWorkerId(workerId: string): { group?: string; model?: string } {
  const [group, ...modelParts] = workerId.split(":");
  if (!group || modelParts.length === 0) return {};
  return { group, model: modelParts.join(":") };
}

function isDoneEvent(value: unknown): value is DoneEvent {
  return (
    typeof value === "object" &&
    value !== null &&
    "sessionId" in value &&
    "strategy" in value &&
    "durationMs" in value
  );
}

export function hydrateRunStateFromSession(detail: SessionDetail): RunState {
  const { session, subtasks } = detail;
  const doneEvent = isDoneEvent(session.result) ? session.result : null;
  const spans: TraceSpan[] = [];

  if (session.strategy === "direct-answer") {
    const answerPayload =
      doneEvent && doneEvent.strategy === "direct-answer" ? doneEvent : null;
    spans.push({
      id: "stage:direct-answer",
      kind: "direct-answer",
      title: "Direct Answer",
      group: answerPayload?.group,
      model: answerPayload?.model,
      status: session.status === "failed" ? "failed" : "completed",
      offsetMs: 0,
      durationMs: session.durationMs ?? answerPayload?.durationMs ?? 0,
      usage: answerPayload?.usage,
      input: { userGoal: session.userGoal },
      output: answerPayload ? { answer: answerPayload.answer } : session.result,
      error: session.errorMessage ?? undefined,
      raw: session.result,
    });
  } else {
    const planTasksById = new Map(
      (session.plan?.subtasks ?? []).map((t) => [t.id, t]),
    );

    if (session.plan) {
      spans.push({
        id: "stage:plan",
        kind: "plan",
        title: `Plan · ${session.plan.subtasks.length} ${
          session.plan.subtasks.length === 1 ? "subtarea" : "subtareas"
        }`,
        subtitle: session.plan.goalSummary,
        status: "completed",
        offsetMs: 0,
        durationMs: 0,
        input: {
          userGoal: session.userGoal,
          repoPath: session.repoPath,
        },
        output: {
          goalSummary: session.plan.goalSummary,
          subtasks: session.plan.subtasks.map((s) => ({
            id: s.id,
            title: s.title,
            recommendedWorker: s.recommendedWorker,
            dependsOn: s.dependsOn,
            complexity: s.complexity,
          })),
        },
        raw: session.plan,
      });
    }

    const doneResults =
      doneEvent && doneEvent.strategy !== "direct-answer"
        ? doneEvent.results
        : undefined;

    for (const sub of subtasks) {
      const planned = planTasksById.get(sub.taskId);
      const taskResult = doneResults?.[sub.taskId];
      const { group, model } = splitWorkerId(sub.workerId);
      const offsetMs = Math.max(0, sub.createdAt - session.createdAt);
      const isSkipped =
        sub.status === "failed" &&
        (sub.error?.includes("DEPENDENCY_FAILED") ?? false);
      const spanStatus: SpanStatus = isSkipped ? "skipped" : sub.status;

      spans.push({
        id: `task:${sub.taskId}`,
        kind: planned?.kind === "synthesis" ? "synthesis" : "subtask",
        title: sub.title,
        subtitle: sub.taskId,
        group: taskResult?.group ?? group,
        model: taskResult?.model ?? model,
        status: spanStatus,
        offsetMs,
        durationMs: sub.durationMs ?? taskResult?.durationMs ?? 0,
        usage: taskResult?.usage,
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
          : { taskId: sub.taskId },
        output:
          sub.summary !== null
            ? {
                success: sub.status === "completed",
                summary: sub.summary,
              }
            : null,
        logs: sub.logs,
        logEntries: parsePersistedLogs(sub.logs),
        error: sub.error ?? undefined,
        raw: taskResult ?? sub,
      });
    }
  }

  return {
    status: session.status,
    request: {
      userGoal: session.userGoal,
      repoPath: session.repoPath,
    },
    sessionId: session.id,
    strategy: session.strategy,
    startedAt: session.createdAt,
    durationMs: session.durationMs,
    totalUsage: doneEvent?.usage ?? null,
    routeEvent: null,
    planEvent: null,
    doneEvent,
    errorMessage: session.errorMessage,
    spans,
    events: [],
  };
}
