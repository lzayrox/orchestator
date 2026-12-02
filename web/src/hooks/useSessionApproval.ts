import { useCallback, useEffect, useState } from "react";
import type { SessionDiff } from "@orchestrator/shared";
import {
  approveSession,
  fetchSessionDiff,
  rejectSession,
} from "@/api/sessions.api";
import type { ConnectionConfig } from "@/types/connection";

interface UseSessionApprovalOptions {
  config: ConnectionConfig;
  sessionId: string | null;
  isAwaitingApproval: boolean;
  onApproved: () => void;
  onRejected: (reason: string) => void;
}

export function useSessionApproval({
  config,
  sessionId,
  isAwaitingApproval,
  onApproved,
  onRejected,
}: UseSessionApprovalOptions) {
  const [sessionDiff, setSessionDiff] = useState<SessionDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const resetApproval = useCallback(() => {
    setSessionDiff(null);
    setApprovalError(null);
  }, []);

  useEffect(() => {
    if (!isAwaitingApproval || !sessionId) {
      return;
    }
    let cancelled = false;
    setDiffLoading(true);
    setApprovalError(null);
    void fetchSessionDiff(config, sessionId)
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
  }, [config, isAwaitingApproval, sessionId]);

  const approve = useCallback(async () => {
    if (!sessionId || approvalBusy) return;
    setApprovalBusy(true);
    setApprovalError(null);
    try {
      await approveSession(config, sessionId);
      setSessionDiff(null);
      onApproved();
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : String(err));
    } finally {
      setApprovalBusy(false);
    }
  }, [approvalBusy, config, onApproved, sessionId]);

  const reject = useCallback(async () => {
    if (!sessionId || approvalBusy) return;
    setApprovalBusy(true);
    setApprovalError(null);
    try {
      await rejectSession(config, sessionId);
      setSessionDiff(null);
      onRejected("Changes discarded by user.");
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : String(err));
    } finally {
      setApprovalBusy(false);
    }
  }, [approvalBusy, config, onRejected, sessionId]);

  return {
    sessionDiff,
    diffLoading,
    approvalBusy,
    approvalError,
    resetApproval,
    approve,
    reject,
  };
}
