import type {
  DoneEvent,
  LogEntryType,
  ProgressLogEntry,
  SessionDetail,
  SessionTurn,
} from "@orchestrator/shared";
import type { CompletedTurnView, RunState } from "@/types/run";
import type { SpanStatus, TraceSpan } from "@/types/trace";
import {
  buildDirectAnswerSpan,
  buildPlanSpan,
  buildSubtaskSpan,
  executionNodeToSpan,
  splitWorkerId,
} from "@/utils/spans";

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

function isDoneEvent(value: unknown): value is DoneEvent {
  return (
    typeof value === "object" &&
    value !== null &&
    "sessionId" in value &&
    "strategy" in value &&
    "durationMs" in value
  );
}

function buildSpansForTurn(turn: SessionTurn, repoPath: string): TraceSpan[] {
  if (turn.nodes && turn.nodes.length > 0) {
    return turn.nodes.map(executionNodeToSpan);
  }

  const doneEvent = isDoneEvent(turn.result) ? turn.result : null;
  const spans: TraceSpan[] = [];
  const routeOffsetMs = turn.route?.durationMs ?? 0;

  if (turn.route) {
    spans.push({
      id: "stage:route",
      kind: "route",
      title: turn.route.title ?? `Route · ${turn.route.strategy}`,
      subtitle: turn.route.category,
      group: turn.route.group,
      model: turn.route.model,
      status: "completed",
      offsetMs: 0,
      durationMs: turn.route.durationMs,
      usage: turn.route.usage,
      targetFiles: turn.route.targetFiles,
      input: {
        userGoal: turn.userGoal,
        repoPath,
      },
      output: {
        strategy: turn.route.strategy,
        category: turn.route.category,
        complexity: turn.route.complexity,
        language: turn.route.language,
        recommendedWorker: turn.route.recommendedWorker,
        reasoning: turn.route.reasoning,
      },
      raw: turn.route,
    });
  }

  if (turn.strategy === "direct-answer") {
    const answerPayload =
      doneEvent && doneEvent.strategy === "direct-answer" ? doneEvent : null;
    spans.push(
      buildDirectAnswerSpan({
        group: answerPayload?.group,
        model: answerPayload?.model,
        status: turn.status === "failed" ? "failed" : "completed",
        offsetMs: routeOffsetMs,
        durationMs: turn.durationMs ?? answerPayload?.durationMs ?? 0,
        usage: answerPayload?.usage,
        userGoal: turn.userGoal,
        output: answerPayload ? { answer: answerPayload.answer } : turn.result,
        error: turn.errorMessage ?? undefined,
        raw: turn.result,
      }),
    );
    return spans;
  }

  const planTasksById = new Map(
    (turn.plan?.subtasks ?? []).map((t) => [t.id, t]),
  );

  if (turn.plan) {
    spans.push(
      buildPlanSpan({
        plan: turn.plan,
        offsetMs: routeOffsetMs,
        durationMs: 0,
        userGoal: turn.userGoal,
        repoPath,
        raw: turn.plan,
      }),
    );
  }

  const doneResults =
    doneEvent && doneEvent.strategy !== "direct-answer"
      ? doneEvent.results
      : undefined;

  for (const sub of turn.subtasks) {
    const planned = planTasksById.get(sub.taskId);
    const taskResult = doneResults?.[sub.taskId];
    const { group, model } = splitWorkerId(sub.workerId);
    const offsetMs = Math.max(0, sub.createdAt - turn.createdAt);
    const isSkipped =
      sub.status === "failed" &&
      (sub.error?.includes("DEPENDENCY_FAILED") ?? false);
    const spanStatus: SpanStatus = isSkipped ? "skipped" : sub.status;

    spans.push(
      buildSubtaskSpan({
        taskId: sub.taskId,
        title: sub.title,
        planned,
        group: taskResult?.group ?? group,
        model: taskResult?.model ?? model,
        status: spanStatus,
        offsetMs,
        durationMs: sub.durationMs ?? taskResult?.durationMs ?? 0,
        usage: taskResult?.usage,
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
      }),
    );
  }

  return spans;
}

function hydrateTurnView(turn: SessionTurn, repoPath: string): CompletedTurnView {
  const doneEvent = isDoneEvent(turn.result) ? turn.result : null;
  return {
    id: turn.id,
    turnIndex: turn.turnIndex,
    userGoal: turn.userGoal,
    status: turn.status,
    strategy: turn.strategy,
    durationMs: turn.durationMs,
    totalUsage: doneEvent?.usage ?? null,
    doneEvent,
    errorMessage: turn.errorMessage,
    spans: buildSpansForTurn(turn, repoPath),
    events: [],
  };
}

export function hydrateRunStateFromSession(detail: SessionDetail): RunState {
  const { session, subtasks, turns } = detail;
  const resolvedTurns: SessionTurn[] =
    turns && turns.length > 0
      ? turns
      : [
          {
            id: `${session.id}:turn-1`,
            sessionId: session.id,
            turnIndex: 1,
            userGoal: session.userGoal,
            strategy: session.strategy,
            route: session.route ?? null,
            status: session.status,
            plan: session.plan,
            result: session.result,
            errorMessage: session.errorMessage,
            durationMs: session.durationMs,
            createdAt: session.createdAt,
            updatedAt: session.updatedAt,
            subtasks,
          },
        ];

  const hydratedTurns = resolvedTurns.map((turn) =>
    hydrateTurnView(turn, session.repoPath),
  );
  const latest = hydratedTurns[hydratedTurns.length - 1]!;
  const latestRawTurn = resolvedTurns[resolvedTurns.length - 1]!;
  const previousTurns = hydratedTurns.slice(0, -1);

  return {
    status: session.status,
    request: {
      sessionId: session.id,
      userGoal: latest.userGoal,
      repoPath: session.repoPath,
    },
    sessionId: session.id,
    sessionTitle: session.title ?? null,
    activeTurnId: latest.id,
    activeTurnIndex: latest.turnIndex,
    previousTurns,
    strategy: latest.strategy,
    startedAt: session.createdAt,
    durationMs: latest.durationMs,
    totalUsage: latest.totalUsage,
    routeEvent: latestRawTurn.route ?? session.route ?? null,
    planEvent: null,
    doneEvent: latest.doneEvent,
    errorMessage: latest.errorMessage ?? session.errorMessage,
    spans: latest.spans,
    events: [],
  };
}
