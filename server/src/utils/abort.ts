export function ensureNotAborted(
  signal?: AbortSignal,
  message = "Execution aborted by client.",
): void {
  if (signal?.aborted) {
    throw new Error(message);
  }
}
