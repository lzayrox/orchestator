import type { TokenUsage } from "../contracts/provider";

function sumOptional(a?: number, b?: number): number | undefined {
  if (a === undefined && b === undefined) return undefined;
  return (a ?? 0) + (b ?? 0);
}

function subtractOptional(a?: number, b?: number): number | undefined {
  if (a === undefined) return undefined;
  return Math.max(0, a - (b ?? 0));
}

export function sumTokenUsage(
  items: ReadonlyArray<TokenUsage | undefined>,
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

export function mergeUsage(
  current: TokenUsage | null,
  incoming?: TokenUsage,
): TokenUsage | null {
  if (!incoming) return current;
  if (!current) return { ...incoming };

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

export function subtractUsage(
  total?: TokenUsage,
  part?: TokenUsage,
): TokenUsage | undefined {
  if (!total) return undefined;
  if (!part) return total;

  return {
    inputTokens: subtractOptional(total.inputTokens, part.inputTokens),
    outputTokens: subtractOptional(total.outputTokens, part.outputTokens),
    cachedInputTokens: subtractOptional(
      total.cachedInputTokens,
      part.cachedInputTokens,
    ),
    thinkingTokens: subtractOptional(total.thinkingTokens, part.thinkingTokens),
    totalTokens: Math.max(0, total.totalTokens - part.totalTokens),
  };
}
