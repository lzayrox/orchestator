import type {
  OrchestrateEventMap,
  OrchestrateEventName,
  Session,
  SessionDetail,
  SessionDiff,
} from "@orchestrator/shared";
import type {
  ConnectionConfig,
  OrchestrateRequest,
  ProviderOption,
} from "../types/workbench";

function buildHeaders(
  config: ConnectionConfig,
  contentType?: string,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (contentType) {
    headers["Content-Type"] = contentType;
  }
  if (config.apiToken.trim()) {
    headers.Authorization = `Bearer ${config.apiToken.trim()}`;
  }
  return headers;
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export async function fetchProviders(
  config: ConnectionConfig,
  filters?: { available?: boolean; canPlan?: boolean; canWork?: boolean },
): Promise<ProviderOption[]> {
  const base = trimTrailingSlash(config.apiUrl);
  const params = new URLSearchParams();
  if (filters?.available !== undefined) {
    params.set("available", String(filters.available));
  }
  if (filters?.canPlan !== undefined) {
    params.set("canPlan", String(filters.canPlan));
  }
  if (filters?.canWork !== undefined) {
    params.set("canWork", String(filters.canWork));
  }

  const query = params.toString();
  const url = `${base}/api/v1/providers${query ? `?${query}` : ""}`;
  const res = await fetch(url, {
    headers: buildHeaders(config),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} al consultar /api/v1/providers`);
  }

  const body = (await res.json()) as { providers: ProviderOption[] };
  return body.providers;
}

function parseSseBlock(
  block: string,
): { event: string; data: string } | null {
  let eventName = "message";
  const dataLines: string[] = [];

  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      eventName = rawLine.slice(6).trim();
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) return null;
  return { event: eventName, data: dataLines.join("\n") };
}

export async function streamOrchestrate(
  config: ConnectionConfig,
  body: OrchestrateRequest,
  onEvent: <K extends OrchestrateEventName>(
    event: K,
    data: OrchestrateEventMap[K],
  ) => void,
  signal: AbortSignal,
): Promise<void> {
  const base = trimTrailingSlash(config.apiUrl);
  const res = await fetch(`${base}/api/v1/orchestrate`, {
    method: "POST",
    headers: buildHeaders(config, "application/json"),
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }

  if (!res.body) {
    throw new Error("El servidor no devolvio un stream SSE.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };

  if (signal.aborted) {
    onAbort();
    throw new DOMException("Aborted", "AbortError");
  }
  signal.addEventListener("abort", onAbort, { once: true });

  const dispatch = (block: string) => {
    if (signal.aborted) return;
    const parsed = parseSseBlock(block);
    if (!parsed) return;
    try {
      const payload = JSON.parse(
        parsed.data,
      ) as OrchestrateEventMap[OrchestrateEventName];
      onEvent(parsed.event as OrchestrateEventName, payload);
    } catch {
      return;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        if (part.trim()) dispatch(part);
      }
    }

    if (signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      dispatch(buffer);
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}

export async function fetchSessionDiff(
  config: ConnectionConfig,
  sessionId: string,
): Promise<SessionDiff> {
  const base = trimTrailingSlash(config.apiUrl);
  const res = await fetch(`${base}/api/v1/sessions/${sessionId}/diff`, {
    headers: buildHeaders(config),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }

  return (await res.json()) as SessionDiff;
}

export async function approveSession(
  config: ConnectionConfig,
  sessionId: string,
): Promise<{ approved: boolean; sessionId: string; changedFiles: string[] }> {
  const base = trimTrailingSlash(config.apiUrl);
  const res = await fetch(`${base}/api/v1/sessions/${sessionId}/approve`, {
    method: "POST",
    headers: buildHeaders(config),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }

  return (await res.json()) as {
    approved: boolean;
    sessionId: string;
    changedFiles: string[];
  };
}

export async function rejectSession(
  config: ConnectionConfig,
  sessionId: string,
): Promise<{ rejected: boolean; sessionId: string }> {
  const base = trimTrailingSlash(config.apiUrl);
  const res = await fetch(`${base}/api/v1/sessions/${sessionId}/reject`, {
    method: "POST",
    headers: buildHeaders(config),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }

  return (await res.json()) as { rejected: boolean; sessionId: string };
}

export async function fetchSessions(
  config: ConnectionConfig,
  limit = 50,
  offset = 0,
): Promise<Session[]> {
  const base = trimTrailingSlash(config.apiUrl);
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  const res = await fetch(`${base}/api/v1/sessions?${params.toString()}`, {
    headers: buildHeaders(config),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} al consultar /api/v1/sessions`);
  }

  const body = (await res.json()) as { sessions: Session[] };
  return body.sessions;
}

export async function fetchSessionDetail(
  config: ConnectionConfig,
  sessionId: string,
): Promise<SessionDetail> {
  const base = trimTrailingSlash(config.apiUrl);
  const res = await fetch(`${base}/api/v1/sessions/${sessionId}`, {
    headers: buildHeaders(config),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }

  return (await res.json()) as SessionDetail;
}

export async function deleteSession(
  config: ConnectionConfig,
  sessionId: string,
): Promise<{ deleted: boolean; sessionId: string }> {
  const base = trimTrailingSlash(config.apiUrl);
  const res = await fetch(`${base}/api/v1/sessions/${sessionId}`, {
    method: "DELETE",
    headers: buildHeaders(config),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }

  return (await res.json()) as { deleted: boolean; sessionId: string };
}
