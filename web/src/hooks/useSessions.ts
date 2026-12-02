import { useCallback, useEffect, useState } from "react";
import type { Session } from "@orchestrator/shared";
import {
  deleteSession,
  fetchSessionDetail,
  fetchSessions,
} from "@/api/sessions.api";
import type { ConnectionConfig } from "@/types/connection";
import type { RunState } from "@/types/run";
import { hydrateRunStateFromSession } from "@/utils/sessionHydration";

interface UseSessionsOptions {
  config: ConnectionConfig;
  isRunning: boolean;
  activeSessionId: string | null;
  onHydrateRun: (runState: RunState, repoPath?: string) => void;
  onResetRun: () => void;
}

export function useSessions({
  config,
  isRunning,
  activeSessionId,
  onHydrateRun,
  onResetRun,
}: UseSessionsOptions) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [openingSessionId, setOpeningSessionId] = useState<string | null>(null);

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
    void reloadSessions();
  }, [reloadSessions]);

  const openSession = useCallback(
    async (sessionId: string): Promise<RunState | null> => {
      if (isRunning) return null;
      setOpeningSessionId(sessionId);
      try {
        const detail = await fetchSessionDetail(config, sessionId);
        const hydrated = hydrateRunStateFromSession(detail);
        onHydrateRun(hydrated, detail.session.repoPath || undefined);
        return hydrated;
      } catch (err) {
        setSessionsError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setOpeningSessionId(null);
      }
    },
    [config, isRunning, onHydrateRun],
  );

  const removeSession = useCallback(
    async (sessionId: string) => {
      try {
        await deleteSession(config, sessionId);
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        if (activeSessionId === sessionId && !isRunning) {
          onResetRun();
        }
      } catch (err) {
        setSessionsError(err instanceof Error ? err.message : String(err));
      }
    },
    [activeSessionId, config, isRunning, onResetRun],
  );

  return {
    sessions,
    sessionsLoading,
    sessionsError,
    openingSessionId,
    reloadSessions,
    openSession,
    removeSession,
  };
}
