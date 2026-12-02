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
  defaultCommandTimeoutMs: 30_000,
  maxCommandTimeoutMs: 60_000,
  maxCommandOutputChars: 10_000,
} as const;

const ALLOWED_COMMAND_EXECUTABLES = new Set([
  "bun",
  "bunx",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "node",
  "tsc",
  "vite",
  "vitest",
  "jest",
  "eslint",
  "prettier",
  "python",
  "python3",
  "pip",
  "pip3",
  "pytest",
  "uv",
  "ruff",
  "mypy",
  "cargo",
  "rustc",
  "go",
  "git",
]);

const BLOCKED_GIT_SUBCOMMANDS = new Set([
  "push",
  "reset",
  "clean",
  "checkout",
  "rebase",
  "remote",
  "config",
  "branch",
  "tag",
]);

const SHELL_METACHAR_RE = /[;&|><`\n\r]|\$\(/;

export type CommandValidationResult =
  | { ok: true; argv: string[] }
  | { ok: false; reason: string };

function tokenizeCommand(raw: string): string[] | null {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;

  for (const ch of raw.trim()) {
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }

  if (quote || escaping) return null;
  if (current.length > 0) tokens.push(current);
  return tokens;
}

export function validateShellCommand(command: string): CommandValidationResult {
  const trimmed = command.trim();
  if (!trimmed) {
    return { ok: false, reason: "Command cannot be empty." };
  }
  if (SHELL_METACHAR_RE.test(trimmed)) {
    return {
      ok: false,
      reason:
        "Shell chaining, pipes, redirects, and subshells are not allowed. Call run_command once per command.",
    };
  }
  const argv = tokenizeCommand(trimmed);
  if (!argv || argv.length === 0) {
    return { ok: false, reason: "Command contains unterminated quotes or escape." };
  }
  const executable = argv[0] ?? "";
  if (executable.includes("/") || executable.includes("\\")) {
    return {
      ok: false,
      reason: `Executable paths are not allowed ("${executable}"). Use the bare command name.`,
    };
  }
  if (!ALLOWED_COMMAND_EXECUTABLES.has(executable)) {
    return {
      ok: false,
      reason: `Executable "${executable}" is not in the allowed development commands list.`,
    };
  }
  if (executable === "git") {
    const subcommand = argv[1] ?? "";
    if (!subcommand || BLOCKED_GIT_SUBCOMMANDS.has(subcommand)) {
      return {
        ok: false,
        reason: `Git subcommand "${subcommand || "(none)"}" is not allowed in run_command.`,
      };
    }
  }
  return { ok: true, argv };
}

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
