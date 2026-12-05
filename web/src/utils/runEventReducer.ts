import type {
  OrchestrateEventMap,
  OrchestrateEventName,
  SessionStrategy,
} from "@orchestrator/shared";
import type { LoggedEvent, OrchestrateRequest } from "@/types/orchestrate";
import type { RunState } from "@/types/run";
import type { TraceSpan } from "@/types/trace";
import {
  failRunningSpans,
  splitWorkerId,
  updateSpan,
  upsertSpan,
} from "@/utils/spans";
import { mergeUsage } from "@/utils/tokenUsage";

export const INITIAL_RUN_STATE: RunState = {
  status: "idle",
  request: null,
  sessionId: null,
  sessionTitle: null,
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
    sessionTitle: isFollowUp ? previousState.sessionTitle : null,
    activeTurnId: null,
    activeTurnIndex: archivedTurns.length + 1,
    previousTurns: archivedTurns,
    startedAt,
    spans: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function extractStrategy(output: unknown): SessionStrategy | null {
  if (!isRecord(output)) return null;
  const strategy = output.strategy;
  if (
    strategy === "direct-answer" ||
    strategy === "single-worker" ||
    strategy === "full-dag"
  ) {
    return strategy;
  }
  return null;
}

export function applyOrchestrateEvent<K extends OrchestrateEventName>(
  prev: RunState,
  event: K,
  data: OrchestrateEventMap[K],
  entry: LoggedEvent,
  _request: OrchestrateRequest,
): RunState {
  const next: RunState = {
    ...prev,
    events: [...prev.events, entry],
  };

  if (event === "session") {
    const payload = data as OrchestrateEventMap["session"];
    next.sessionId = payload.sessionId;
    next.activeTurnId = payload.turnId ?? prev.activeTurnId;
    next.activeTurnIndex = payload.turnIndex ?? prev.activeTurnIndex;
    return next;
  }

  if (event === "session:title") {
    const payload = data as OrchestrateEventMap["session:title"];
    if (payload.sessionId === next.sessionId) {
      next.sessionTitle = payload.title;
    }
    return next;
  }

  if (event === "ping") {
    return next;
  }

  if (event === "node:start") {
    const payload = data as OrchestrateEventMap["node:start"];
    const nextSpan: TraceSpan = {
      id: payload.id,
      parentId: payload.parentNodeId,
      depth: payload.depth,
      orderIndex: payload.orderIndex,
      kind: payload.kind,
      title: payload.title,
      subtitle: payload.subtitle ?? undefined,
      group: payload.group ?? undefined,
      model: payload.model ?? undefined,
      status: payload.status ?? "running",
      offsetMs: payload.offsetMs,
      durationMs: null,
      dependsOn: payload.dependsOn,
      targetFiles: payload.targetFiles,
      input: payload.input ?? null,
      output: null,
      logEntries: [],
      raw: payload,
    };
    next.spans = upsertSpan(prev.spans, nextSpan);
    return next;
  }

  if (event === "node:progress") {
    const payload = data as OrchestrateEventMap["node:progress"];
    const sourceModel = payload.entry.source
      ? splitWorkerId(payload.entry.source)
      : {};
    next.spans = updateSpan(prev.spans, payload.nodeId, (existing) => ({
      ...existing,
      group: sourceModel.group ?? existing.group,
      model: sourceModel.model ?? existing.model,
      logEntries: [...(existing.logEntries ?? []), payload.entry],
    }));
    return next;
  }

  if (event === "node:complete") {
    const payload = data as OrchestrateEventMap["node:complete"];
    if (payload.usage) {
      next.totalUsage = mergeUsage(prev.totalUsage, payload.usage);
    }

    const existing = prev.spans.find((s) => s.id === payload.nodeId);
    if (existing?.kind === "route" && existing.depth === 1) {
      const strategy = extractStrategy(payload.output);
      if (strategy) {
        next.strategy = strategy;
      }
    }

    next.spans = updateSpan(prev.spans, payload.nodeId, (span) => ({
      ...span,
      status: payload.status,
      durationMs: payload.durationMs,
      group: payload.group ?? span.group,
      model: payload.model ?? span.model,
      usage: payload.usage ?? span.usage,
      output: payload.output ?? span.output,
      error: payload.error ?? span.error,
      raw: payload,
    }));
    return next;
  }

  if (event === "done") {
    const payload = data as OrchestrateEventMap["done"];
    next.strategy = payload.strategy;
    next.doneEvent = payload;
    next.durationMs = payload.durationMs;
    next.totalUsage = payload.usage ?? prev.totalUsage;
    next.status = !payload.success
      ? "failed"
      : payload.strategy !== "direct-answer" && payload.awaitingApproval
        ? "awaiting_approval"
        : "completed";
    return next;
  }

  if (event === "error") {
    const payload = data as OrchestrateEventMap["error"];
    next.status = "failed";
    next.errorMessage = payload.message;
    next.durationMs = entry.elapsedMs;
    next.spans = failRunningSpans(prev.spans, entry.elapsedMs, payload.message);
    return next;
  }

  return next;
}
