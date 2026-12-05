import { relative, resolve } from "node:path";
import { z } from "zod";
import { resolveSafePath } from "../safe-path";
import { WorktreeToolBase } from "../tool.port";
import {
  WORKTREE_LIMITS,
  isIgnoredRepoFile,
  truncateToLimit,
} from "../worktree-policy";

const ListFilesInputSchema = z.object({
  subpath: z.string().default("."),
  glob: z.string().min(1).optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(WORKTREE_LIMITS.maxListLimit)
    .default(WORKTREE_LIMITS.defaultListLimit),
});

function resolveScanPattern(glob?: string): string {
  if (!glob) return "**/*";
  const trimmed = glob.trim();
  if (!trimmed) return "**/*";
  return trimmed.includes("/") ? trimmed : `**/${trimmed}`;
}

export class ListFilesTool extends WorktreeToolBase<
  typeof ListFilesInputSchema
> {
  readonly name = "list_files";
  readonly description =
    "List files inside a directory of the worktree (excluding dependencies, .git, build outputs, lockfiles, and databases). Optionally filter with a glob such as '*.{tsx,html,css}'.";
  readonly inputSchema = ListFilesInputSchema;

  protected formatParsedLabel(args: z.infer<typeof ListFilesInputSchema>): string {
    return args.glob ? `${args.subpath} (${args.glob})` : args.subpath;
  }

  protected async run(
    worktreePath: string,
    args: z.infer<typeof ListFilesInputSchema>,
  ): Promise<string> {
    const target = resolveSafePath(worktreePath, args.subpath);
    const glob = new Bun.Glob(resolveScanPattern(args.glob));
    const files: string[] = [];
    let truncated = false;

    for await (const entry of glob.scan({ cwd: target, onlyFiles: true })) {
      if (isIgnoredRepoFile(entry)) continue;
      files.push(relative(worktreePath, resolve(target, entry)));
      if (files.length >= args.limit) {
        truncated = true;
        break;
      }
    }

    if (files.length === 0) return "No files found.";
    files.sort();
    const footer = truncated
      ? `\n\n[List capped at ${args.limit} files. Pass a narrower subpath or higher limit.]`
      : "";
    return truncateToLimit(
      `${files.join("\n")}${footer}`,
      WORKTREE_LIMITS.maxToolOutputChars,
      "Pass a narrower subpath.",
    );
  }
}

export const listFilesTool = new ListFilesTool();
