import type { ConnectionConfig } from "@/types/connection";
import { buildApiUrl, buildHeaders } from "@/api/http";

export interface SseMessage {
  event: string;
  data: string;
}

export function parseSseBlock(block: string): SseMessage | null {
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

export async function streamSse(
  config: ConnectionConfig,
  path: string,
  body: unknown,
  onMessage: (message: SseMessage) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch(buildApiUrl(config, path), {
    method: "POST",
    headers: buildHeaders(config, "application/json"),
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`HTTP ${response.status}: ${text || response.statusText}`);
  }

  if (!response.body) {
    throw new Error("El servidor no devolvio un stream SSE.");
  }

  const reader = response.body.getReader();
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
    onMessage(parsed);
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
