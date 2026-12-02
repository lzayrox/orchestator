import type { ConnectionConfig } from "@/types/connection";

export interface JsonRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  errorPrefix?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function buildApiUrl(config: ConnectionConfig, path: string): string {
  const base = trimTrailingSlash(config.apiUrl);
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

export function buildHeaders(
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

export async function requestJson<T>(
  config: ConnectionConfig,
  path: string,
  options: JsonRequestOptions = {},
): Promise<T> {
  const hasBody = options.body !== undefined;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);

  const onExternalAbort = () => timeoutController.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      timeoutController.abort();
    } else {
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  try {
    const response = await fetch(buildApiUrl(config, path), {
      method: options.method ?? "GET",
      headers: buildHeaders(config, hasBody ? "application/json" : undefined),
      body: hasBody ? JSON.stringify(options.body) : undefined,
      signal: timeoutController.signal,
    });

    if (!response.ok) {
      if (options.errorPrefix) {
        throw new Error(`HTTP ${response.status} ${options.errorPrefix}`);
      }
      const text = await response.text();
      throw new Error(
        `HTTP ${response.status}: ${text || response.statusText}`,
      );
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new Error(`Invalid JSON response from ${path}`);
    }
  } finally {
    clearTimeout(timeoutId);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}
