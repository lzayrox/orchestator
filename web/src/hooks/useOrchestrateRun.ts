import { useCallback, useEffect, useRef, useState } from "react";
import type {
  OrchestrateEventMap,
  OrchestrateEventName,
} from "@orchestrator/shared";
import { streamOrchestrate } from "@/api/orchestrate.api";
import type { ConnectionConfig } from "@/types/connection";
import type { LoggedEvent, OrchestrateRequest } from "@/types/orchestrate";
import type { RunState } from "@/types/run";
import {
  INITIAL_RUN_STATE,
  applyOrchestrateEvent,
  createRunningRunState,
} from "@/utils/runEventReducer";
import { failRunningSpans } from "@/utils/spans";

interface UseOrchestrateRunOptions {
  config: ConnectionConfig;
  onBeforeRun?: () => void;
  onSessionStarted?: () => void;
  onRunFinished?: () => void;
}

export function useOrchestrateRun({
  config,
  onBeforeRun,
  onSessionStarted,
  onRunFinished,
}: UseOrchestrateRunOptions) {
  const [runState, setRunState] = useState<RunState>(INITIAL_RUN_STATE);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(0);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const runIdRef = useRef(0);
  const statusRef = useRef(runState.status);
  statusRef.current = runState.status;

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
    const message = "Execution canceled by user.";
    setRunState((prev) => {
      if (prev.status !== "running") return prev;
      const elapsed = prev.startedAt
        ? Math.round(performance.now() - prev.startedAt)
        : (prev.durationMs ?? 0);
      return {
        ...prev,
        status: "aborted",
        durationMs: elapsed,
        errorMessage: message,
        spans: failRunningSpans(prev.spans, elapsed, message),
      };
    });
  }, []);

  const clearRun = useCallback(() => {
    if (runState.status === "running") return;
    setRunState(INITIAL_RUN_STATE);
    setLiveElapsedMs(0);
  }, [runState.status]);

  const hydrateRun = useCallback((nextState: RunState) => {
    if (statusRef.current === "running") return;
    setRunState((prev) => (prev.status === "running" ? prev : nextState));
    setLiveElapsedMs(nextState.durationMs ?? 0);
  }, []);

  const markCompleted = useCallback(() => {
    setRunState((prev) => ({
      ...prev,
      status: "completed",
    }));
  }, []);

  const markFailed = useCallback((errorMessage: string) => {
    setRunState((prev) => ({
      ...prev,
      status: "failed",
      errorMessage,
    }));
  }, []);

  const run = useCallback(
    async (request: OrchestrateRequest) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      runIdRef.current += 1;
      const currentRunId = runIdRef.current;
      seqRef.current = 0;

      const startedAt = performance.now();
      setLiveElapsedMs(0);
      onBeforeRun?.();
      setRunState((prev) => createRunningRunState(request, startedAt, prev));

      const handleEvent = <K extends OrchestrateEventName>(
        event: K,
        data: OrchestrateEventMap[K],
      ) => {
        if (controller.signal.aborted || runIdRef.current !== currentRunId) {
          return;
        }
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

        setRunState((prev) =>
          applyOrchestrateEvent(prev, event, data, entry, request),
        );
        if (event === "session" || event === "session:title") {
          onSessionStarted?.();
        }
      };

      try {
        await streamOrchestrate(config, request, handleEvent, controller.signal);
        if (runIdRef.current !== currentRunId) return;
        setRunState((prev) => {
          if (prev.status !== "running") return prev;
          const elapsed = Math.round(performance.now() - startedAt);
          const message =
            "SSE connection closed before receiving the final event (done/error).";
          return {
            ...prev,
            status: "failed",
            durationMs: elapsed,
            errorMessage: prev.errorMessage ?? message,
            spans: failRunningSpans(prev.spans, elapsed, message),
          };
        });
      } catch (err) {
        if (runIdRef.current !== currentRunId) return;
        const elapsed = Math.round(performance.now() - startedAt);
        if (controller.signal.aborted) {
          const message = "Execution canceled by user.";
          setRunState((prev) => {
            if (prev.status === "aborted") return prev;
            return {
              ...prev,
              status: "aborted",
              durationMs: elapsed,
              errorMessage: message,
              spans: failRunningSpans(prev.spans, elapsed, message),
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
          spans: failRunningSpans(prev.spans, elapsed, message),
        }));
      } finally {
        if (runIdRef.current === currentRunId) {
          onRunFinished?.();
        }
      }
    },
    [config, onBeforeRun, onSessionStarted, onRunFinished],
  );

  return {
    runState,
    liveElapsedMs,
    run,
    abort,
    clearRun,
    hydrateRun,
    markCompleted,
    markFailed,
  };
}
