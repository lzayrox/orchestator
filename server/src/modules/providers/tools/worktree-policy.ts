export const WORKTREE_LIMITS = {
  maxToolOutputChars: 24_000,
  maxFileBytes: 2 * 1024 * 1024,
  maxPreloadTotalChars: 56_000,
  maxPreloadFileChars: 24_000,
  defaultListLimit: 100,
  maxListLimit: 300,
  defaultSearchLimit: 60,
  maxSearchLimit: 150,
  defaultReadLines: 450,
  maxReadLines: 700,
  maxEditOperations: 20,
} as const;

export const IGNORED_DIRS = [
  "node_modules",
  ".git",
  "dist",
  "build",
] as const;

export const IGNORED_FILES = [
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
] as const;

export const IGNORED_EXTENSIONS = [
  ".db",
  ".db-shm",
  ".db-wal",
  ".sqlite",
  ".sqlite3",
] as const;

export function buildRgExcludeGlobs(): string[] {
  return [
    ...IGNORED_DIRS.map((dir) => `!**/${dir}/**`),
    ...IGNORED_FILES.map((file) => `!**/${file}`),
    ...IGNORED_EXTENSIONS.map((ext) => `!**/*${ext}`),
  ];
}

export function isIgnoredRepoFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const segments = normalized.split("/");
  const basename = segments[segments.length - 1] ?? "";

  if (segments.some((seg) => (IGNORED_DIRS as readonly string[]).includes(seg))) {
    return true;
  }
  if ((IGNORED_FILES as readonly string[]).includes(basename)) {
    return true;
  }
  return IGNORED_EXTENSIONS.some((ext) => basename.endsWith(ext));
}

export function truncateToLimit(
  text: string,
  limit: number,
  hint: string,
): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n[Truncated at ${limit} chars. ${hint}]`;
}

export function formatNumberedLines(
  lines: string[],
  startLine: number = 1,
): string {
  return lines
    .map((line, index) => `${startLine + index}| ${line}`)
    .join("\n");
}
