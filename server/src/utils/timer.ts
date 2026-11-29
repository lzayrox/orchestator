export interface Timer {
  elapsedMs(): number;
}

export function startTimer(): Timer {
  const startedAt = performance.now();
  return {
    elapsedMs: () => Math.round(performance.now() - startedAt),
  };
}

export async function measureAsync<T>(
  fn: () => Promise<T>,
): Promise<{ value: T; durationMs: number }> {
  const timer = startTimer();
  const value = await fn();
  return { value, durationMs: timer.elapsedMs() };
}
