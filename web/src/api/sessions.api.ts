import type { Session, SessionDetail, SessionDiff } from "@orchestrator/shared";
import type { ConnectionConfig } from "@/types/connection";
import { requestJson } from "@/api/http";

export interface ApproveSessionResponse {
  approved: boolean;
  sessionId: string;
  changedFiles: string[];
}

export interface RejectSessionResponse {
  rejected: boolean;
  sessionId: string;
}

export interface DeleteSessionResponse {
  deleted: boolean;
  sessionId: string;
}

export async function fetchSessions(
  config: ConnectionConfig,
  limit = 50,
  offset = 0,
): Promise<Session[]> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  const body = await requestJson<{ sessions: Session[] }>(
    config,
    `/api/v1/sessions?${params.toString()}`,
    { errorPrefix: "while querying /api/v1/sessions" },
  );
  return body.sessions;
}

export async function fetchSessionDetail(
  config: ConnectionConfig,
  sessionId: string,
): Promise<SessionDetail> {
  return requestJson<SessionDetail>(config, `/api/v1/sessions/${sessionId}`);
}

export async function deleteSession(
  config: ConnectionConfig,
  sessionId: string,
): Promise<DeleteSessionResponse> {
  return requestJson<DeleteSessionResponse>(
    config,
    `/api/v1/sessions/${sessionId}`,
    { method: "DELETE" },
  );
}

export async function fetchSessionDiff(
  config: ConnectionConfig,
  sessionId: string,
): Promise<SessionDiff> {
  return requestJson<SessionDiff>(config, `/api/v1/sessions/${sessionId}/diff`);
}

export async function approveSession(
  config: ConnectionConfig,
  sessionId: string,
): Promise<ApproveSessionResponse> {
  return requestJson<ApproveSessionResponse>(
    config,
    `/api/v1/sessions/${sessionId}/approve`,
    { method: "POST" },
  );
}

export async function rejectSession(
  config: ConnectionConfig,
  sessionId: string,
): Promise<RejectSessionResponse> {
  return requestJson<RejectSessionResponse>(
    config,
    `/api/v1/sessions/${sessionId}/reject`,
    { method: "POST" },
  );
}
