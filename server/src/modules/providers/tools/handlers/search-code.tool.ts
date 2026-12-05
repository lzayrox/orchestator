import { statSync } from "node:fs";
import { relative } from "node:path";
import { z } from "zod";
import { resolveSafePath } from "../safe-path";
import { WorktreeToolBase } from "../tool.port";
import {
  WORKTREE_LIMITS,
  buildRgExcludeGlobs,
  truncateToLimit,
} from "../worktree-policy";

const SearchCodeInputSchema = z.object({
  query: z.string().min(1),
  subpath: z.string().default("."),
  glob: z.string().min(1).optional(),
  offset: z.number().int().min(0).default(0),
  limit: z
    .number()
    .int()
    .min(1)
    .max(WORKTREE_LIMITS.maxSearchLimit)
    .default(WORKTREE_LIMITS.defaultSearchLimit),
});

export class SearchCodeTool extends WorktreeToolBase<
  typeof SearchCodeInputSchema
> {
  readonly name = "search_code";
  readonly description =
    "Search text or regex with ripgrep inside the worktree. Optionally filter files with glob (e.g. '*.{tsx,html,css}'). Output is paginated; use offset/limit or subpath to inspect more matches.";
  readonly inputSchema = SearchCodeInputSchema;

  protected formatParsedLabel(args: z.infer<typeof SearchCodeInputSchema>): string {
    return args.glob ? `${args.query} (${args.glob})` : args.query;
  }

  protected async run(
    worktreePath: string,
    args: z.infer<typeof SearchCodeInputSchema>,
  ): Promise<string> {
    const target = resolveSafePath(worktreePath, args.subpath);
    let isDir: boolean;
    try {
      isDir = statSync(target).isDirectory();
    } catch {
      return `Path not found: ${args.subpath}`;
    }
    const spawnCwd = isDir ? target : worktreePath;
    const rgTarget = isDir ? "." : relative(worktreePath, target);
    const includeGlobArgs = args.glob ? ["--glob", args.glob] : [];
    const excludeGlobArgs = buildRgExcludeGlobs().flatMap((g) => ["--glob", g]);
    const proc = Bun.spawn(
      [
        "rg",
        "-n",
        "-C",
        "2",
        "--max-count",
        "10",
        "--max-columns",
        "200",
        "--max-columns-preview",
        ...includeGlobArgs,
        ...excludeGlobArgs,
        "--",
        args.query,
        rgTarget,
      ],
      { cwd: spawnCwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    );

    const out = (await new Response(proc.stdout).text()).trim();
    if (!out) return "No matches found.";

    const lines = out.split("\n");
    const page = lines.slice(args.offset, args.offset + args.limit);
    const shownEnd = args.offset + page.length;
    const footer =
      shownEnd < lines.length
        ? `\n\n[Showing lines ${args.offset + 1}-${shownEnd} of ${lines.length}. Call search_code with offset=${shownEnd} or narrow subpath/query.]`
        : "";

    return truncateToLimit(
      `${page.join("\n")}${footer}`,
      WORKTREE_LIMITS.maxToolOutputChars,
      "Narrow query/subpath or reduce limit.",
    );
  }
}

export const searchCodeTool = new SearchCodeTool();
