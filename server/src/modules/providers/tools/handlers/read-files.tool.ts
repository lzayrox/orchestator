import { z } from "zod";
import { resolveSafePath } from "../safe-path";
import { defineWorktreeTool } from "../tool.port";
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

function resolveTargetPaths(args: {
  paths?: string[];
  path?: string;
}): string[] {
  if (args.paths && args.paths.length > 0) return args.paths;
  if (args.path) return [args.path];
  return [];
}

export const readFilesTool = defineWorktreeTool({
  name: "read_files",
  description:
    "Read one or multiple files in chunks by line range. Pass paths: string[] (or path: string for a single file). Defaults to the first 450 lines per file.",
  inputSchema: ReadFilesInputSchema,
  formatLabel: (args) => {
    const start = args.startLine ?? 1;
    const end = args.endLine ?? start + WORKTREE_LIMITS.defaultReadLines - 1;
    return `${resolveTargetPaths(args).join(", ")} [L${start}-${end}]`;
  },
  async execute(worktreePath, args) {
    const targetPaths = resolveTargetPaths(args);
    const startLine = args.startLine;
    const requestedEnd =
      args.endLine !== undefined
        ? Math.max(startLine, args.endLine)
        : startLine + WORKTREE_LIMITS.defaultReadLines - 1;
    const endLine = Math.min(
      requestedEnd,
      startLine + WORKTREE_LIMITS.maxReadLines - 1,
    );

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
  },
});
