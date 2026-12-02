import type {
  OrchestrateEventMap,
  OrchestrateEventName,
} from "@orchestrator/shared";
import type { LoggedEvent, OrchestrateRequest } from "@/types/orchestrate";
import type { RunState } from "@/types/run";
import type { TraceSpan } from "@/types/trace";
import {
  buildDirectAnswerSpan,
  buildPlanSpan,
  buildSubtaskSpan,
  failRunningSpans,
  splitWorkerId,
  updateSpan,
  upsertSpan,
} from "@/utils/spans";
import { mergeUsage, subtractUsage } from "@/utils/tokenUsage";

export const INITIAL_RUN_STATE: RunState = {
  status: "idle",
  request: null,
  sessionId: null,
  activeTurnId: null,
  activeTurnIndex: 1,
  previousTurns: [],
  strategy: null,
  startedAt: null,
  durationMs: null,
  totalUsage: null,
  routeEvent: null,
  planEvent: null,
  doneEvent: null,
  errorMessage: null,
  spans: [],
  events: [],
};

export function createRunningRunState(
  request: OrchestrateRequest,
  startedAt: number,
  previousState?: RunState,
): RunState {
  const isFollowUp =
    Boolean(request.sessionId) &&
    previousState !== undefined &&
    previousState.sessionId === request.sessionId &&
    previousState.request !== null;

  const archivedTurns = isFollowUp
    ? [
        ...previousState.previousTurns,
        {
          id:
            previousState.activeTurnId ??
            `turn-${previousState.previousTurns.length + 1}`,
          turnIndex:
            previousState.activeTurnIndex ||
            previousState.previousTurns.length + 1,
          userGoal: previousState.request!.userGoal,
          status: previousState.status,
          strategy: previousState.strategy,
          durationMs: previousState.durationMs,
          totalUsage: previousState.totalUsage,
          doneEvent: previousState.doneEvent,
          errorMessage: previousState.errorMessage,
          spans: previousState.spans,
          events: previousState.events,
        },
      ]
    : [];

  return {
    ...INITIAL_RUN_STATE,
    status: "running",
    request,
    sessionId: isFollowUp ? previousState.sessionId : null,
    activeTurnId: null,
    activeTurnIndex: archivedTurns.length + 1,
    previousTurns: archivedTurns,
    startedAt,
    spans: [
      {
        id: "stage:route",
        kind: "route",
        title: "Router · Classification",
        status: "running",
        offsetMs: 0,
        durationMs: null,
        input: {
          userGoal: request.userGoal,
          repoPath: request.repoPath,
          routerId: request.routerId ?? "default",
        },
        output: null,
        raw: null,
      },
    ],
  };
}

function applyRouteEvent(
  prev: RunState,
  next: RunState,
  spans: TraceSpan[],
  payload: OrchestrateEventMap["route"],
  request: OrchestrateRequest,
  elapsedMs: number,
): TraceSpan[] {
  const routeId = payload.id ?? "stage:route";
  const isInitialRoute = routeId === "stage:route";

  if (isInitialRoute) {
    next.strategy = payload.strategy;
    next.routeEvent = payload;
  }
  next.totalUsage = mergeUsage(prev.totalUsage, payload.usage);

  let updatedSpans = upsertSpan(spans, {
    id: routeId,
    kind: "route",
    title: payload.title ?? `Route · ${payload.strategy}`,
    subtitle: payload.category,
    group: payload.group,
    model: payload.model,
    status: "completed",
    offsetMs: Math.max(0, elapsedMs - payload.durationMs),
    durationMs: payload.durationMs,
    usage: payload.usage,
    targetFiles: payload.targetFiles,
    input: {
      userGoal: request.userGoal,
      repoPath: request.repoPath,
      routerId: request.routerId ?? "default",
    },
    output: {
      strategy: payload.strategy,
      category: payload.category,
      complexity: payload.complexity,
      language: payload.language,
      recommendedWorker: payload.recommendedWorker,
      reasoning: payload.reasoning,
    },
    raw: payload,
  });

  if (!isInitialRoute) {
    return updatedSpans;
  }

  if (payload.strategy === "direct-answer") {
    updatedSpans = upsertSpan(
      updatedSpans,
      buildDirectAnswerSpan({
        status: "running",
        offsetMs: elapsedMs,
        durationMs: null,
        userGoal: request.userGoal,
      }),
    );
  } else if (payload.strategy === "full-dag") {
    updatedSpans = upsertSpan(updatedSpans, {
      id: "stage:plan",
      kind: "plan",
      title: "Planner · Building DAG",
      status: "running",
      offsetMs: elapsedMs,
      durationMs: null,
      input: {
        userGoal: request.userGoal,
        repoPath: request.repoPath,
        plannerId: request.plannerId ?? "default",
      },
      output: null,
      raw: null,
    });
  }

  return updatedSpans;
}

function applyPlanEvent(
  prev: RunState,
  next: RunState,
  spans: TraceSpan[],
  payload: OrchestrateEventMap["plan"],
  request: OrchestrateRequest,
  elapsedMs: number,
): TraceSpan[] {
  next.planEvent = payload;
  next.totalUsage = mergeUsage(prev.totalUsage, payload.usage);

  let updatedSpans = upsertSpan(
    spans,
    buildPlanSpan({
      plan: payload,
      subtitle: payload.source,
      group: payload.group,
      model: payload.model,
      offsetMs: Math.max(0, elapsedMs - payload.durationMs),
      durationMs: payload.durationMs,
      usage: payload.usage,
      userGoal: request.userGoal,
      repoPath: request.repoPath,
      plannerId: request.plannerId ?? "default",
      raw: payload,
    }),
  );

  for (const task of payload.subtasks) {
    updatedSpans = upsertSpan(
      updatedSpans,
      buildSubtaskSpan({
        taskId: task.id,
        title: task.title,
        planned: task,
        status: "pending",
        offsetMs: elapsedMs,
        durationMs: null,
        logs: "",
        raw: task,
      }),
    );
  }

  return updatedSpans;
}

function applyTaskProgressEvent(
  spans: TraceSpan[],
  payload: OrchestrateEventMap["task:progress"],
): TraceSpan[] {
  const spanId = payload.taskId.startsWith("stage:")
    ? payload.taskId
    : `task:${payload.taskId}`;
  const formatted = `[${payload.entry.type.toUpperCase()}]: ${payload.entry.text}\n`;

  return updateSpan(spans, spanId, (s) => {
    let group = s.group;
    let model = s.model;
    if ((!group || !model) && payload.entry.source) {
      const parsed = splitWorkerId(payload.entry.source);
      if (parsed.group && parsed.model) {
        group = group ?? parsed.group;
        model = model ?? parsed.model;
      }
    }
    return {
      ...s,
      group,
      model,
      logs: `${s.logs ?? ""}${formatted}`,
      logEntries: [...(s.logEntries ?? []), payload.entry],
    };
  });
}

function applyDoneEvent(
  prev: RunState,
  next: RunState,
  spans: TraceSpan[],
  payload: OrchestrateEventMap["done"],
  request: OrchestrateRequest,
): TraceSpan[] {
  next.doneEvent = payload;
  const awaitingApproval =
    payload.strategy !== "direct-answer" && Boolean(payload.awaitingApproval);
  next.status = !payload.success
    ? "failed"
    : awaitingApproval
      ? "awaiting_approval"
      : "completed";
  next.durationMs = payload.durationMs;
  if (payload.usage) {
    next.totalUsage = payload.usage;
  }

  if (payload.strategy !== "direct-answer") {
    return spans;
  }

  const routeDuration = prev.routeEvent?.durationMs ?? 0;
  const answerDuration = Math.max(0, payload.durationMs - routeDuration);
  const answerUsage = subtractUsage(payload.usage, prev.routeEvent?.usage);

  return upsertSpan(
    spans,
    buildDirectAnswerSpan({
      group: payload.group,
      model: payload.model,
      status: "completed",
      offsetMs: routeDuration,
      durationMs: answerDuration,
      usage: answerUsage,
      userGoal: request.userGoal,
      output: { answer: payload.answer },
      raw: payload,
    }),
  );
}

export function applyOrchestrateEvent<K extends OrchestrateEventName>(
  prev: RunState,
  event: K,
  data: OrchestrateEventMap[K],
  entry: LoggedEvent,
  request: OrchestrateRequest,
): RunState {
  let spans = prev.spans;
  const next: RunState = {
    ...prev,
    events: [...prev.events, entry],
  };

  if (event === "session") {
    const payload = data as OrchestrateEventMap["session"];
    next.sessionId = payload.sessionId;
    if (payload.turnId) {
      next.activeTurnId = payload.turnId;
    }
    if (payload.turnIndex !== undefined) {
      next.activeTurnIndex = payload.turnIndex;
    }
  } else if (event === "route") {
    spans = applyRouteEvent(
      prev,
      next,
      spans,
      data as OrchestrateEventMap["route"],
      request,
      entry.elapsedMs,
    );
  } else if (event === "plan") {
    spans = applyPlanEvent(
      prev,
      next,
      spans,
      data as OrchestrateEventMap["plan"],
      request,
      entry.elapsedMs,
    );
  } else if (event === "task:start") {
    const payload = data as OrchestrateEventMap["task:start"];
    const spanId = `task:${payload.taskId}`;
    if (spans.some((s) => s.id === spanId)) {
      spans = updateSpan(spans, spanId, (s) => ({
        ...s,
        status: "running",
        group: payload.group,
        model: payload.model,
        offsetMs: entry.elapsedMs,
      }));
    } else {
      spans = upsertSpan(
        spans,
        buildSubtaskSpan({
          taskId: payload.taskId,
          title: payload.title,
          group: payload.group,
          model: payload.model,
          status: "running",
          offsetMs: entry.elapsedMs,
          durationMs: null,
          logs: "",
          raw: payload,
        }),
      );
    }
  } else if (event === "task:progress") {
    spans = applyTaskProgressEvent(
      spans,
      data as OrchestrateEventMap["task:progress"],
    );
  } else if (event === "task:complete") {
    const payload = data as OrchestrateEventMap["task:complete"];
    next.totalUsage = mergeUsage(prev.totalUsage, payload.result.usage);
    spans = updateSpan(spans, `task:${payload.taskId}`, (s) => ({
      ...s,
      status: payload.result.success ? "completed" : "failed",
      group: payload.result.group,
      model: payload.result.model,
      durationMs: payload.result.durationMs,
      usage: payload.result.usage,
      output: {
        success: payload.result.success,
        summary: payload.result.summary,
      },
      error: payload.result.error,
      raw: payload,
    }));
  } else if (event === "task:skipped") {
    const payload = data as OrchestrateEventMap["task:skipped"];
    spans = updateSpan(spans, `task:${payload.taskId}`, (s) => ({
      ...s,
      status: "skipped",
      group: payload.group,
      model: payload.model,
      offsetMs: entry.elapsedMs,
      durationMs: 0,
      error: payload.reason,
      output: {
        reason: payload.reason,
        failedDependencies: payload.failedDependencies,
      },
      raw: payload,
    }));
  } else if (event === "done") {
    spans = applyDoneEvent(
      prev,
      next,
      spans,
      data as OrchestrateEventMap["done"],
      request,
    );
  } else if (event === "error") {
    const payload = data as OrchestrateEventMap["error"];
    next.status = "failed";
    next.errorMessage = payload.message;
    next.durationMs = entry.elapsedMs;
    spans = failRunningSpans(spans, entry.elapsedMs, payload.message);
  }

  next.spans = spans;
  return next;
}
