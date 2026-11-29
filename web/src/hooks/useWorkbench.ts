import { useCallback, useEffect, useRef, useState } from "react";
import type {
  OrchestrateEventMap,
  OrchestrateEventName,
  Session,
  SessionDiff,
  TokenUsage,
} from "@orchestrator/shared";
import {
  approveSession,
  deleteSession,
  fetchProviders,
  fetchSessionDetail,
  fetchSessions,
  fetchSessionDiff,
  rejectSession,
  streamOrchestrate,
} from "../api/orchestrator.client";
import { hydrateRunStateFromSession } from "../utils/sessionHydration";
import type {
  ConnectionConfig,
  LoggedEvent,
  OrchestrateRequest,
  ProviderOption,
  RunState,
  TraceSpan,
} from "../types/workbench";

const STORAGE_KEYS = {
  apiUrl: "orch.apiUrl",
  apiToken: "orch.apiToken",
  repoPath: "orch.repoPath",
  projects: "orch.projects",
} as const;

function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/\/+$/, "");
  return stripped || "/";
}

function loadSavedProjects(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.projects);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const normalized = normalizeProjectPath(item);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
    return result;
  } catch {
    return [];
  }
}

const DEFAULT_API_URL =
  import.meta.env.VITE_API_URL ?? "http://localhost:3001";

const INITIAL_RUN_STATE: RunState = {
  status: "idle",
  request: null,
  sessionId: null,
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

function mergeUsage(
  current: TokenUsage | null,
  incoming?: TokenUsage,
): TokenUsage | null {
  if (!incoming) return current;
  if (!current) return { ...incoming };

  const sumOptional = (a?: number, b?: number): number | undefined => {
    if (a === undefined && b === undefined) return undefined;
    return (a ?? 0) + (b ?? 0);
  };

  return {
    inputTokens: sumOptional(current.inputTokens, incoming.inputTokens),
    outputTokens: sumOptional(current.outputTokens, incoming.outputTokens),
    cachedInputTokens: sumOptional(
      current.cachedInputTokens,
      incoming.cachedInputTokens,
    ),
    thinkingTokens: sumOptional(
      current.thinkingTokens,
      incoming.thinkingTokens,
    ),
    totalTokens: current.totalTokens + incoming.totalTokens,
  };
}

function subtractUsage(
  total?: TokenUsage,
  part?: TokenUsage,
): TokenUsage | undefined {
  if (!total) return undefined;
  if (!part) return total;
  const sub = (a?: number, b?: number): number | undefined => {
    if (a === undefined) return undefined;
    return Math.max(0, a - (b ?? 0));
  };
  return {
    inputTokens: sub(total.inputTokens, part.inputTokens),
    outputTokens: sub(total.outputTokens, part.outputTokens),
    cachedInputTokens: sub(total.cachedInputTokens, part.cachedInputTokens),
    thinkingTokens: sub(total.thinkingTokens, part.thinkingTokens),
    totalTokens: Math.max(0, total.totalTokens - part.totalTokens),
  };
}

function upsertSpan(spans: TraceSpan[], nextSpan: TraceSpan): TraceSpan[] {
  const index = spans.findIndex((s) => s.id === nextSpan.id);
  if (index === -1) return [...spans, nextSpan];
  const copy = [...spans];
  const existing = copy[index]!;
  copy[index] = {
    ...nextSpan,
    logs: nextSpan.logs ?? existing.logs,
    logEntries: nextSpan.logEntries ?? existing.logEntries,
  };
  return copy;
}

function updateSpan(
  spans: TraceSpan[],
  id: string,
  updater: (span: TraceSpan) => TraceSpan,
): TraceSpan[] {
  return spans.map((s) => (s.id === id ? updater(s) : s));
}

export function useWorkbench() {
  const [config, setConfig] = useState<ConnectionConfig>(() => ({
    apiUrl: localStorage.getItem(STORAGE_KEYS.apiUrl) ?? DEFAULT_API_URL,
    apiToken: localStorage.getItem(STORAGE_KEYS.apiToken) ?? "",
  }));

  const [repoPath, setRepoPath] = useState<string>(
    () =>
      localStorage.getItem(STORAGE_KEYS.repoPath) ??
      "/home/lzirox/Projects/orchestrator",
  );
  const [savedProjects, setSavedProjects] = useState<string[]>(loadSavedProjects);

  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [openingSessionId, setOpeningSessionId] = useState<string | null>(null);
  const [runState, setRunState] = useState<RunState>(INITIAL_RUN_STATE);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(0);
  const [sessionDiff, setSessionDiff] = useState<SessionDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const updateConfig = useCallback((next: ConnectionConfig) => {
    setConfig(next);
    localStorage.setItem(STORAGE_KEYS.apiUrl, next.apiUrl);
    localStorage.setItem(STORAGE_KEYS.apiToken, next.apiToken);
  }, []);

  const updateRepoPath = useCallback((next: string) => {
    const normalized = normalizeProjectPath(next);
    setRepoPath(normalized);
    localStorage.setItem(STORAGE_KEYS.repoPath, normalized);
  }, []);

  const addProject = useCallback(
    (rawPath: string) => {
      const normalized = normalizeProjectPath(rawPath);
      if (!normalized) return;
      setSavedProjects((prev) => {
        const next = [normalized, ...prev.filter((p) => p !== normalized)];
        localStorage.setItem(STORAGE_KEYS.projects, JSON.stringify(next));
        return next;
      });
      updateRepoPath(normalized);
    },
    [updateRepoPath],
  );

  const removeProject = useCallback((rawPath: string) => {
    const normalized = normalizeProjectPath(rawPath);
    if (!normalized) return;
    setSavedProjects((prev) => {
      const next = prev.filter((p) => p !== normalized);
      localStorage.setItem(STORAGE_KEYS.projects, JSON.stringify(next));
      return next;
    });
  }, []);

  const reloadProviders = useCallback(async () => {
    setProvidersLoading(true);
    setProvidersError(null);
    try {
      const list = await fetchProviders(config);
      setProviders(list);
    } catch (err) {
      setProvidersError(err instanceof Error ? err.message : String(err));
    } finally {
      setProvidersLoading(false);
    }
  }, [config]);

  const reloadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const list = await fetchSessions(config);
      setSessions(list);
    } catch (err) {
      setSessionsError(err instanceof Error ? err.message : String(err));
    } finally {
      setSessionsLoading(false);
    }
  }, [config]);

  useEffect(() => {
    void reloadProviders();
    void reloadSessions();
  }, [reloadProviders, reloadSessions]);

  useEffect(() => {
    if (runState.status !== "running" || runState.startedAt === null) {
      return;
    }
    const startedAt = runState.startedAt;
    const interval = setInterval(() => {
      setLiveElapsedMs(Math.round(performance.now() - startedAt));
    }, 100);
    return () => clearInterval(interval);
  }, [runState.status, runState.startedAt]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const abort = useCallback(() => {
    abortRef.current?.abort();
    const message = "Ejecucion cancelada por el usuario.";
    setRunState((prev) => {
      if (prev.status !== "running") return prev;
      const elapsed = prev.startedAt
        ? Math.round(performance.now() - prev.startedAt)
        : prev.durationMs ?? 0;
      return {
        ...prev,
        status: "aborted",
        durationMs: elapsed,
        errorMessage: message,
        spans: prev.spans.map((s) =>
          s.status === "running"
            ? {
                ...s,
                status: "failed",
                durationMs: Math.max(0, elapsed - s.offsetMs),
                error: message,
              }
            : s,
        ),
      };
    });
  }, []);

  const clearRun = useCallback(() => {
    if (runState.status === "running") return;
    setRunState(INITIAL_RUN_STATE);
    setLiveElapsedMs(0);
    setSessionDiff(null);
    setApprovalError(null);
  }, [runState.status]);

  const openSession = useCallback(
    async (sessionId: string): Promise<RunState | null> => {
      if (runState.status === "running") return null;
      setOpeningSessionId(sessionId);
      setSessionDiff(null);
      setApprovalError(null);
      try {
        const detail = await fetchSessionDetail(config, sessionId);
        const hydrated = hydrateRunStateFromSession(detail);
        setRunState(hydrated);
        setLiveElapsedMs(hydrated.durationMs ?? 0);
        if (detail.session.repoPath) {
          updateRepoPath(detail.session.repoPath);
        }
        return hydrated;
      } catch (err) {
        setSessionsError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setOpeningSessionId(null);
      }
    },
    [config, runState.status, updateRepoPath],
  );

  const removeSession = useCallback(
    async (sessionId: string) => {
      try {
        await deleteSession(config, sessionId);
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        if (runState.sessionId === sessionId && runState.status !== "running") {
          setRunState(INITIAL_RUN_STATE);
          setLiveElapsedMs(0);
          setSessionDiff(null);
          setApprovalError(null);
        }
      } catch (err) {
        setSessionsError(err instanceof Error ? err.message : String(err));
      }
    },
    [config, runState.sessionId, runState.status],
  );

  useEffect(() => {
    if (runState.status !== "awaiting_approval" || !runState.sessionId) {
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
    setApprovalError(null);
    void fetchSessionDiff(config, runState.sessionId)
      .then((diff) => {
        if (!cancelled) setSessionDiff(diff);
      })
      .catch((err) => {
        if (!cancelled) {
          setApprovalError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [config, runState.status, runState.sessionId]);

  const approve = useCallback(async () => {
    if (!runState.sessionId || approvalBusy) return;
    setApprovalBusy(true);
    setApprovalError(null);
    try {
      await approveSession(config, runState.sessionId);
      setSessionDiff(null);
      setRunState((prev) => ({
        ...prev,
        status: "completed",
      }));
      void reloadSessions();
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : String(err));
    } finally {
      setApprovalBusy(false);
    }
  }, [approvalBusy, config, reloadSessions, runState.sessionId]);

  const reject = useCallback(async () => {
    if (!runState.sessionId || approvalBusy) return;
    setApprovalBusy(true);
    setApprovalError(null);
    try {
      await rejectSession(config, runState.sessionId);
      setSessionDiff(null);
      setRunState((prev) => ({
        ...prev,
        status: "failed",
        errorMessage: "Cambios descartados por el usuario.",
      }));
      void reloadSessions();
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : String(err));
    } finally {
      setApprovalBusy(false);
    }
  }, [approvalBusy, config, reloadSessions, runState.sessionId]);

  const run = useCallback(
    async (request: OrchestrateRequest) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      seqRef.current = 0;

      const startedAt = performance.now();
      setLiveElapsedMs(0);
      setSessionDiff(null);
      setApprovalError(null);
      setRunState({
        ...INITIAL_RUN_STATE,
        status: "running",
        request,
        startedAt,
        spans: [
          {
            id: "stage:route",
            kind: "route",
            title: "Router · Clasificacion",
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
      });

      const handleEvent = <K extends OrchestrateEventName>(
        event: K,
        data: OrchestrateEventMap[K],
      ) => {
        if (controller.signal.aborted) return;
        const now = Date.now();
        const elapsedMs = Math.round(performance.now() - startedAt);
        seqRef.current += 1;
        const entry = {
          seq: seqRef.current,
          event,
          data,
          receivedAt: now,
          elapsedMs,
        } as LoggedEvent;

        setRunState((prev) => {
          let spans = prev.spans;
          const next: RunState = {
            ...prev,
            events: [...prev.events, entry],
          };

          if (event === "session") {
            const payload = data as OrchestrateEventMap["session"];
            next.sessionId = payload.sessionId;
          } else if (event === "route") {
            const payload = data as OrchestrateEventMap["route"];
            next.strategy = payload.strategy;
            next.routeEvent = payload;
            next.totalUsage = mergeUsage(prev.totalUsage, payload.usage);

            spans = upsertSpan(spans, {
              id: "stage:route",
              kind: "route",
              title: `Route · ${payload.strategy}`,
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
                recommendedWorker: payload.recommendedWorker,
                reasoning: payload.reasoning,
              },
              raw: payload,
            });

            if (payload.strategy === "direct-answer") {
              spans = upsertSpan(spans, {
                id: "stage:direct-answer",
                kind: "direct-answer",
                title: "Direct Answer",
                status: "running",
                offsetMs: elapsedMs,
                durationMs: null,
                input: { userGoal: request.userGoal },
                output: null,
                raw: null,
              });
            } else if (payload.strategy === "full-dag") {
              spans = upsertSpan(spans, {
                id: "stage:plan",
                kind: "plan",
                title: "Planner · Generando DAG",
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
          } else if (event === "plan") {
            const payload = data as OrchestrateEventMap["plan"];
            next.planEvent = payload;
            next.totalUsage = mergeUsage(prev.totalUsage, payload.usage);

            spans = upsertSpan(spans, {
              id: "stage:plan",
              kind: "plan",
              title: `Plan · ${payload.subtasks.length} ${
                payload.subtasks.length === 1 ? "subtarea" : "subtareas"
              }`,
              subtitle: payload.source,
              group: payload.group,
              model: payload.model,
              status: "completed",
              offsetMs: Math.max(0, elapsedMs - payload.durationMs),
              durationMs: payload.durationMs,
              usage: payload.usage,
              input: {
                userGoal: request.userGoal,
                repoPath: request.repoPath,
                plannerId: request.plannerId ?? "default",
              },
              output: {
                goalSummary: payload.goalSummary,
                subtasks: payload.subtasks.map((s) => ({
                  id: s.id,
                  title: s.title,
                  recommendedWorker: s.recommendedWorker,
                  dependsOn: s.dependsOn,
                  complexity: s.complexity,
                })),
              },
              raw: payload,
            });

            for (const task of payload.subtasks) {
              const [plannedGroup, ...modelParts] =
                task.recommendedWorker.split(":");
              spans = upsertSpan(spans, {
                id: `task:${task.id}`,
                kind: task.kind === "synthesis" ? "synthesis" : "subtask",
                title: task.title,
                subtitle: task.id,
                group: plannedGroup || undefined,
                model: modelParts.join(":") || undefined,
                status: "pending",
                offsetMs: elapsedMs,
                durationMs: null,
                dependsOn: task.dependsOn,
                targetFiles: task.targetFiles,
                input: {
                  taskId: task.id,
                  instruction: task.instruction,
                  targetFiles: task.targetFiles,
                  dependsOn: task.dependsOn,
                  recommendedWorker: task.recommendedWorker,
                  complexity: task.complexity,
                },
                output: null,
                logs: "",
                raw: task,
              });
            }
          } else if (event === "task:start") {
            const payload = data as OrchestrateEventMap["task:start"];
            spans = updateSpan(spans, `task:${payload.taskId}`, (s) => ({
              ...s,
              status: "running",
              group: payload.group,
              model: payload.model,
              offsetMs: elapsedMs,
            }));
          } else if (event === "task:progress") {
            const payload = data as OrchestrateEventMap["task:progress"];
            const spanId = payload.taskId.startsWith("stage:")
              ? payload.taskId
              : `task:${payload.taskId}`;
            const formatted = `[${payload.entry.type.toUpperCase()}]: ${payload.entry.text}\n`;
            spans = updateSpan(spans, spanId, (s) => {
              let group = s.group;
              let model = s.model;
              if ((!group || !model) && payload.entry.source) {
                const [srcGroup, ...srcModel] = payload.entry.source.split(":");
                if (srcGroup && srcModel.length > 0) {
                  group = group ?? srcGroup;
                  model = model ?? srcModel.join(":");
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
              offsetMs: elapsedMs,
              durationMs: 0,
              error: payload.reason,
              output: {
                reason: payload.reason,
                failedDependencies: payload.failedDependencies,
              },
              raw: payload,
            }));
          } else if (event === "done") {
            const payload = data as OrchestrateEventMap["done"];
            next.doneEvent = payload;
            const awaitingApproval =
              payload.strategy !== "direct-answer" &&
              Boolean(payload.awaitingApproval);
            next.status = !payload.success
              ? "failed"
              : awaitingApproval
                ? "awaiting_approval"
                : "completed";
            next.durationMs = payload.durationMs;
            if (payload.usage) {
              next.totalUsage = payload.usage;
            }
            if (payload.strategy === "direct-answer") {
              const routeDuration = prev.routeEvent?.durationMs ?? 0;
              const answerDuration = Math.max(
                0,
                payload.durationMs - routeDuration,
              );
              const answerUsage = subtractUsage(
                payload.usage,
                prev.routeEvent?.usage,
              );
              spans = upsertSpan(spans, {
                id: "stage:direct-answer",
                kind: "direct-answer",
                title: "Direct Answer",
                group: payload.group,
                model: payload.model,
                status: "completed",
                offsetMs: routeDuration,
                durationMs: answerDuration,
                usage: answerUsage,
                input: { userGoal: request.userGoal },
                output: { answer: payload.answer },
                raw: payload,
              });
            }
          } else if (event === "error") {
            const payload = data as OrchestrateEventMap["error"];
            next.status = "failed";
            next.errorMessage = payload.message;
            next.durationMs = elapsedMs;
            spans = spans.map((s) =>
              s.status === "running"
                ? {
                    ...s,
                    status: "failed",
                    durationMs: Math.max(0, elapsedMs - s.offsetMs),
                    error: payload.message,
                  }
                : s,
            );
          }

          next.spans = spans;
          return next;
        });
      };

      try {
        await streamOrchestrate(config, request, handleEvent, controller.signal);
        setRunState((prev) => {
          if (prev.status !== "running") return prev;
          const elapsed = Math.round(performance.now() - startedAt);
          const message =
            "La conexion SSE termino antes de recibir el evento final (done/error).";
          return {
            ...prev,
            status: "failed",
            durationMs: elapsed,
            errorMessage: prev.errorMessage ?? message,
            spans: prev.spans.map((s) =>
              s.status === "running"
                ? {
                    ...s,
                    status: "failed",
                    durationMs: Math.max(0, elapsed - s.offsetMs),
                    error: message,
                  }
                : s,
            ),
          };
        });
      } catch (err) {
        const elapsed = Math.round(performance.now() - startedAt);
        if (controller.signal.aborted) {
          const message = "Ejecucion cancelada por el usuario.";
          setRunState((prev) => {
            if (prev.status === "aborted") return prev;
            return {
              ...prev,
              status: "aborted",
              durationMs: elapsed,
              errorMessage: message,
              spans: prev.spans.map((s) =>
                s.status === "running"
                  ? {
                      ...s,
                      status: "failed",
                      durationMs: Math.max(0, elapsed - s.offsetMs),
                      error: message,
                    }
                  : s,
              ),
            };
          });
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        setRunState((prev) => ({
          ...prev,
          status: "failed",
          durationMs: elapsed,
          errorMessage: message,
          spans: prev.spans.map((s) =>
            s.status === "running"
              ? {
                  ...s,
                  status: "failed",
                  durationMs: Math.max(0, elapsed - s.offsetMs),
                  error: message,
                }
              : s,
          ),
        }));
      } finally {
        void reloadSessions();
      }
    },
    [config, reloadSessions],
  );

  return {
    config,
    updateConfig,
    repoPath,
    updateRepoPath,
    savedProjects,
    addProject,
    removeProject,
    providers,
    providersLoading,
    providersError,
    reloadProviders,
    sessions,
    sessionsLoading,
    sessionsError,
    openingSessionId,
    reloadSessions,
    openSession,
    removeSession,
    runState,
    liveElapsedMs,
    sessionDiff,
    diffLoading,
    approvalBusy,
    approvalError,
    run,
    abort,
    clearRun,
    approve,
    reject,
  };
}
