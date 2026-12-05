import { z } from "zod";
import { resolveSafePath } from "../safe-path";
import {
  WorktreeToolBase,
  type ToolExecutionResult,
} from "../tool.port";
import type { ToolSessionState } from "../tool-session";
import {
  WORKTREE_LIMITS,
  formatNumberedLines,
  truncateToLimit,
} from "../worktree-policy";

const ReadFilesInputSchema = z
  .object({
    paths: z.array(z.string().min(1)).min(1).optional(),
    path: z.string().min(1).optional(),
    startLine: z.number().int().min(1).default(1),
    endLine: z.number().int().min(1).optional(),
  })
  .refine((data) => Boolean(data.paths?.length || data.path), {
    message: "Provide paths (string[]) or path (string).",
  });

type ReadFilesArgs = z.infer<typeof ReadFilesInputSchema>;

function resolveTargetPaths(args: {
  paths?: string[];
  path?: string;
}): string[] {
  if (args.paths && args.paths.length > 0) return args.paths;
  if (args.path) return [args.path];
  return [];
}

function resolveLineRange(args: ReadFilesArgs): [number, number] {
  const startLine = args.startLine;
  const requestedEnd =
    args.endLine !== undefined
      ? Math.max(startLine, args.endLine)
      : startLine + WORKTREE_LIMITS.defaultReadLines - 1;
  const endLine = Math.min(
    requestedEnd,
    startLine + WORKTREE_LIMITS.maxReadLines - 1,
  );
  return [startLine, endLine];
}

export class ReadFilesTool extends WorktreeToolBase<
  typeof ReadFilesInputSchema
> {
  readonly name = "read_files";
  readonly description =
    "Read one or multiple files in chunks by line range. Pass paths: string[] (or path: string for a single file). Defaults to the first 450 lines per file.";
  readonly inputSchema = ReadFilesInputSchema;

  protected formatParsedLabel(args: ReadFilesArgs): string {
    const [start, end] = resolveLineRange(args);
    return `${resolveTargetPaths(args).join(", ")} [L${start}-${end}]`;
  }

  protected override buildDedupeKey(): string | null {
    return null;
  }

  protected override async executeInSession(
    worktreePath: string,
    args: ReadFilesArgs,
    session: ToolSessionState | undefined,
    signal?: AbortSignal,
  ): Promise<ToolExecutionResult> {
    if (!session) {
      return { output: await this.run(worktreePath, args) };
    }

    const targetPaths = resolveTargetPaths(args);
    const range = resolveLineRange(args);
    const skippedPreloaded: string[] = [];
    const skippedCovered: string[] = [];
    const pathsToRead: string[] = [];

    for (const rawPath of targetPaths) {
      if (session.isPreloaded(rawPath)) {
        skippedPreloaded.push(rawPath);
        continue;
      }
      const covered = session.findCoveredInterval(rawPath, range);
      if (covered) {
        skippedCovered.push(
          `${rawPath} [covered by L${covered[0]}-${covered[1]}]`,
        );
      } else {
        pathsToRead.push(rawPath);
      }
    }

    const notes: string[] = [];
    if (skippedPreloaded.length > 0) {
      notes.push(
        `Already preloaded in full in the initial prompt (do not re-read): ${skippedPreloaded.join(", ")}`,
      );
    }
    if (skippedCovered.length > 0) {
      notes.push(
        `Already read in earlier turns (use previous output): ${skippedCovered.join(", ")}`,
      );
    }

    if (pathsToRead.length === 0) {
      return {
        output: notes.join("\n"),
        warning: `skipped redundant read_files (${[...skippedPreloaded, ...skippedCovered].join(", ")})`,
      };
    }

    const fetched = await this.run(worktreePath, {
      ...args,
      paths: pathsToRead,
    });
    if (!signal?.aborted) {
      for (const rawPath of pathsToRead) {
        session.recordReadInterval(rawPath, range);
      }
    }

    return {
      output: notes.length > 0 ? `${notes.join("\n")}\n\n${fetched}` : fetched,
    };
  }

  protected async run(
    worktreePath: string,
    args: ReadFilesArgs,
  ): Promise<string> {
    const targetPaths = resolveTargetPaths(args);
    const [startLine, endLine] = resolveLineRange(args);

    const results = await Promise.all(
      targetPaths.map(async (p) => {
        const file = Bun.file(resolveSafePath(worktreePath, p));
        if (!(await file.exists())) return `=== ${p} (NOT FOUND) ===`;
        if (file.size > WORKTREE_LIMITS.maxFileBytes) {
          return `=== ${p} (SKIPPED: file size ${file.size} bytes exceeds ${WORKTREE_LIMITS.maxFileBytes} byte limit) ===`;
        }
        const allLines = (await file.text()).split("\n");
        const totalLines = allLines.length;
        const slice = allLines.slice(startLine - 1, endLine);
        const actualEnd = startLine - 1 + slice.length;
        const more =
          actualEnd < totalLines
            ? `\n[More lines available: call read_files with startLine=${actualEnd + 1} to continue.]`
            : "";
        return `=== ${p} (lines ${startLine}-${actualEnd} of ${totalLines}) ===\n${formatNumberedLines(slice, startLine)}${more}`;
      }),
    );

    return truncateToLimit(
      results.join("\n\n"),
      WORKTREE_LIMITS.maxToolOutputChars,
      "Read fewer files per call or request a smaller startLine/endLine range.",
    );
  }
}

export const readFilesTool = new ReadFilesTool();
