export type LineInterval = [number, number];

export function normalizeToolPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function mergeLineInterval(
  existing: LineInterval[],
  next: LineInterval,
): LineInterval[] {
  const sorted = [...existing, next].sort((a, b) => a[0] - b[0]);
  const merged: LineInterval[] = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (!last || start > last[1] + 1) {
      merged.push([start, end]);
    } else if (end > last[1]) {
      last[1] = end;
    }
  }
  return merged;
}

function findCoveringInterval(
  intervals: LineInterval[],
  target: LineInterval,
): LineInterval | undefined {
  return intervals.find(
    ([start, end]) => target[0] >= start && target[1] <= end,
  );
}

export class ToolSessionState {
  private readonly preloadedFiles: Set<string>;
  private readonly readIntervalsByFile = new Map<string, LineInterval[]>();
  private readonly seenCallKeys = new Set<string>();

  constructor(preloadedFiles: string[] = []) {
    this.preloadedFiles = new Set(preloadedFiles.map(normalizeToolPath));
  }

  hasExecutedCall(key: string): boolean {
    return this.seenCallKeys.has(key);
  }

  recordCall(key: string): void {
    this.seenCallKeys.add(key);
  }

  isPreloaded(rawPath: string): boolean {
    return this.preloadedFiles.has(normalizeToolPath(rawPath));
  }

  findCoveredInterval(
    rawPath: string,
    range: LineInterval,
  ): LineInterval | undefined {
    const norm = normalizeToolPath(rawPath);
    return findCoveringInterval(this.readIntervalsByFile.get(norm) ?? [], range);
  }

  recordReadInterval(rawPath: string, range: LineInterval): void {
    const norm = normalizeToolPath(rawPath);
    const updated = mergeLineInterval(
      this.readIntervalsByFile.get(norm) ?? [],
      range,
    );
    this.readIntervalsByFile.set(norm, updated);
  }

  invalidateReadOnlyCache(): void {
    this.seenCallKeys.clear();
  }

  invalidatePaths(rawPaths: string[]): void {
    for (const rawPath of rawPaths) {
      const norm = normalizeToolPath(rawPath);
      this.preloadedFiles.delete(norm);
      this.readIntervalsByFile.delete(norm);
    }
    this.seenCallKeys.clear();
  }

  invalidateAll(): void {
    this.preloadedFiles.clear();
    this.readIntervalsByFile.clear();
    this.seenCallKeys.clear();
  }
}
