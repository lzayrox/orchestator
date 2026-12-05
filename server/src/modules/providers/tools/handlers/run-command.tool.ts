import { statSync } from "node:fs";
import { z } from "zod";
import { resolveSafePath } from "../safe-path";
import { WorktreeToolBase } from "../tool.port";
import type { ToolSessionState } from "../tool-session";
import {
  WORKTREE_LIMITS,
  truncateToLimit,
  validateShellCommand,
} from "../worktree-policy";

const RunCommandInputSchema = z.object({
  command: z
    .string()
    .min(1)
    .describe(
      "Single development command to execute (e.g. 'bun install', 'bun test', 'bun run typecheck'). No shell chaining or pipes.",
    ),
  cwd: z
    .string()
    .default(".")
    .describe("Optional relative subdirectory inside the worktree."),
  timeoutMs: z
    .number()
    .int()
    .min(1_000)
    .max(WORKTREE_LIMITS.maxCommandTimeoutMs)
    .default(WORKTREE_LIMITS.defaultCommandTimeoutMs),
});

type RunCommandArgs = z.infer<typeof RunCommandInputSchema>;

export class RunCommandTool extends WorktreeToolBase<
  typeof RunCommandInputSchema
> {
  readonly name = "run_command";
  readonly description =
    "Run a single safe development command (bun, npm, pnpm, yarn, node, tsc, vite, pytest, cargo, go, read-only git) inside the worktree. Do NOT use for listing files (use list_files) or creating directories (edit_files creates parent directories automatically). Disabled in read-only mode.";
  override readonly readOnly = false;
  readonly inputSchema = RunCommandInputSchema;

  protected formatParsedLabel(args: RunCommandArgs): string {
    return args.cwd && args.cwd !== "."
      ? `${args.command} @ ${args.cwd}`
      : args.command;
  }

  protected override afterMutate(
    _args: RunCommandArgs,
    session: ToolSessionState,
  ): void {
    session.invalidateAll();
  }

  protected async run(
    worktreePath: string,
    args: RunCommandArgs,
    signal?: AbortSignal,
  ): Promise<string> {
    if (signal?.aborted) {
      return "ERROR: Command aborted before start.";
    }

    const validation = validateShellCommand(args.command);
    if (!validation.ok) {
      return `ERROR: ${validation.reason}`;
    }

    const resolvedCwd = resolveSafePath(worktreePath, args.cwd);
    let isDirectory = false;
    try {
      isDirectory = statSync(resolvedCwd).isDirectory();
    } catch {
      isDirectory = false;
    }
    if (!isDirectory) {
      return `ERROR: Working directory does not exist: ${args.cwd}`;
    }

    const proc = Bun.spawn(validation.argv, {
      cwd: resolvedCwd,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        CI: "true",
        NO_COLOR: "1",
      },
    });

    let timedOut = false;
    let aborted = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill();
      } catch {
        proc.kill(9);
      }
    }, args.timeoutMs);

    const onAbort = () => {
      aborted = true;
      try {
        proc.kill();
      } catch {
        proc.kill(9);
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);

      if (aborted) {
        return "ERROR: Command aborted by client.";
      }
      if (timedOut) {
        return `ERROR: Command timed out after ${args.timeoutMs}ms.`;
      }

      const sections = [`Exit code: ${exitCode}`];
      if (stdout.trim()) {
        sections.push(`STDOUT:\n${stdout.trim()}`);
      }
      if (stderr.trim()) {
        sections.push(`STDERR:\n${stderr.trim()}`);
      }
      if (!stdout.trim() && !stderr.trim()) {
        sections.push("(no output)");
      }

      return truncateToLimit(
        sections.join("\n\n"),
        WORKTREE_LIMITS.maxCommandOutputChars,
        "Run a more targeted command or filter output.",
      );
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}

export const runCommandTool = new RunCommandTool();
