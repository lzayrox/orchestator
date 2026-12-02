import { useCallback, useRef } from "react";
import { useConnectionConfig } from "@/hooks/useConnectionConfig";
import { useOrchestrateRun } from "@/hooks/useOrchestrateRun";
import { useProjects } from "@/hooks/useProjects";
import { useProviders } from "@/hooks/useProviders";
import { useSessionApproval } from "@/hooks/useSessionApproval";
import { useSessions } from "@/hooks/useSessions";
import type { RunState } from "@/types/run";

export function useWorkbench() {
  const { config, updateConfig } = useConnectionConfig();
  const { repoPath, updateRepoPath, savedProjects, addProject, removeProject } =
    useProjects();
  const { providers, providersLoading, providersError, reloadProviders } =
    useProviders(config);

  const reloadSessionsRef = useRef<() => Promise<void>>(async () => {});
  const resetApprovalRef = useRef<() => void>(() => {});

  const handleBeforeRun = useCallback(() => {
    resetApprovalRef.current();
  }, []);

  const handleSessionStarted = useCallback(() => {
    void reloadSessionsRef.current();
  }, []);

  const handleRunFinished = useCallback(() => {
    void reloadSessionsRef.current();
  }, []);

  const {
    runState,
    liveElapsedMs,
    run,
    abort,
    clearRun: clearOrchestrateRun,
    hydrateRun,
    markCompleted,
    markFailed,
  } = useOrchestrateRun({
    config,
    onBeforeRun: handleBeforeRun,
    onSessionStarted: handleSessionStarted,
    onRunFinished: handleRunFinished,
  });

  const clearRun = useCallback(() => {
    if (runState.status === "running") return;
    clearOrchestrateRun();
    resetApprovalRef.current();
  }, [clearOrchestrateRun, runState.status]);

  const handleHydrateRun = useCallback(
    (nextState: RunState, sessionRepoPath?: string) => {
      resetApprovalRef.current();
      hydrateRun(nextState);
      if (sessionRepoPath) {
        updateRepoPath(sessionRepoPath);
      }
    },
    [hydrateRun, updateRepoPath],
  );

  const {
    sessions,
    sessionsLoading,
    sessionsError,
    openingSessionId,
    reloadSessions,
    openSession,
    removeSession,
  } = useSessions({
    config,
    isRunning: runState.status === "running",
    activeSessionId: runState.sessionId,
    onHydrateRun: handleHydrateRun,
    onResetRun: clearRun,
  });

  reloadSessionsRef.current = reloadSessions;

  const handleApproved = useCallback(() => {
    markCompleted();
    void reloadSessions();
  }, [markCompleted, reloadSessions]);

  const handleRejected = useCallback(
    (reason: string) => {
      markFailed(reason);
      void reloadSessions();
    },
    [markFailed, reloadSessions],
  );

  const {
    sessionDiff,
    diffLoading,
    approvalBusy,
    approvalError,
    resetApproval,
    approve,
    reject,
  } = useSessionApproval({
    config,
    sessionId: runState.sessionId,
    isAwaitingApproval: runState.status === "awaiting_approval",
    onApproved: handleApproved,
    onRejected: handleRejected,
  });

  resetApprovalRef.current = resetApproval;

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
