import type { TokenUsage } from "@orchestrator/shared";

export function sumTokenUsage(
  items: Array<TokenUsage | undefined>,
): TokenUsage | undefined {
  let hasAny = false;
  let totalTokens = 0;
  let inputTokens = 0;
  let hasInput = false;
  let outputTokens = 0;
  let hasOutput = false;
  let cachedInputTokens = 0;
  let hasCached = false;
  let thinkingTokens = 0;
  let hasThinking = false;

  for (const item of items) {
    if (!item) continue;
    hasAny = true;
    totalTokens += item.totalTokens;
    if (item.inputTokens !== undefined) {
      hasInput = true;
      inputTokens += item.inputTokens;
    }
    if (item.outputTokens !== undefined) {
      hasOutput = true;
      outputTokens += item.outputTokens;
    }
    if (item.cachedInputTokens !== undefined) {
      hasCached = true;
      cachedInputTokens += item.cachedInputTokens;
    }
    if (item.thinkingTokens !== undefined) {
      hasThinking = true;
      thinkingTokens += item.thinkingTokens;
    }
  }

  if (!hasAny) return undefined;

  return {
    ...(hasInput ? { inputTokens } : {}),
    ...(hasOutput ? { outputTokens } : {}),
    ...(hasCached ? { cachedInputTokens } : {}),
    ...(hasThinking ? { thinkingTokens } : {}),
    totalTokens,
  };
}

export function parseCodexUsage(text: string): TokenUsage | undefined {
  const matches = [...text.matchAll(/tokens used\s+([\d,]+)/gi)];
  const last = matches[matches.length - 1];
  if (!last?.[1]) return undefined;
  const totalTokens = Number(last[1].replace(/,/g, ""));
  if (!Number.isFinite(totalTokens) || totalTokens < 0) return undefined;
  return { totalTokens: Math.trunc(totalTokens) };
}

interface AgyUsagePayload {
  input_tokens?: number;
  output_tokens?: number;
  thinking_tokens?: number;
  cache_read_tokens?: number;
  total_tokens?: number;
}

interface AgyUsageEnvelope {
  event?: string;
  usage?: AgyUsagePayload;
  result?: {
    usage?: AgyUsagePayload;
  };
}

function toTokenUsage(u: AgyUsagePayload | undefined): TokenUsage | undefined {
  if (!u) return undefined;
  const total =
    u.total_tokens ?? (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
  if (!Number.isFinite(total)) return undefined;
  return {
    ...(typeof u.input_tokens === "number"
      ? { inputTokens: u.input_tokens }
      : {}),
    ...(typeof u.output_tokens === "number"
      ? { outputTokens: u.output_tokens }
      : {}),
    ...(typeof u.cache_read_tokens === "number"
      ? { cachedInputTokens: u.cache_read_tokens }
      : {}),
    ...(typeof u.thinking_tokens === "number"
      ? { thinkingTokens: u.thinking_tokens }
      : {}),
    totalTokens: total,
  };
}

export function parseAgyUsage(raw: string): TokenUsage | undefined {
  const trimmed = raw.trim();
  const lines = trimmed.split(/\r?\n/).reverse();
  for (const line of lines) {
    const start = line.indexOf("{");
    if (start < 0) continue;
    try {
      const parsed = JSON.parse(line.slice(start)) as AgyUsageEnvelope;
      const usage = toTokenUsage(parsed.result?.usage ?? parsed.usage);
      if (usage) return usage;
    } catch {
      continue;
    }
  }
  const jsonStart = trimmed.indexOf("{");
  if (jsonStart < 0) return undefined;
  try {
    const parsed = JSON.parse(trimmed.slice(jsonStart)) as AgyUsageEnvelope;
    return toTokenUsage(parsed.result?.usage ?? parsed.usage);
  } catch {
    return undefined;
  }
}
