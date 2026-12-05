import { basename } from "node:path";
import { z } from "zod";
import { resolveSafePath } from "../safe-path";
import { WorktreeToolBase } from "../tool.port";
import type { ToolSessionState } from "../tool-session";
import { WORKTREE_LIMITS, truncateToLimit } from "../worktree-policy";

function validateJsonIfRequired(filePath: string, content: string): string | null {
  const name = basename(filePath).toLowerCase();
  if (
    !name.endsWith(".json") ||
    name.startsWith("tsconfig") ||
    name.startsWith("jsconfig")
  ) {
    return null;
  }
  try {
    JSON.parse(content);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

const EditOperationSchema = z.object({
  path: z.string().min(1),
  mode: z.enum(["patch", "write"]),
  search: z
    .string()
    .optional()
    .describe("Exact block to replace (required when mode='patch')"),
  content: z.string().describe("Replacement text or full file content"),
});

const EditFilesInputSchema = z.object({
  operations: z
    .array(EditOperationSchema)
    .min(1)
    .max(WORKTREE_LIMITS.maxEditOperations),
});

type EditFilesArgs = z.infer<typeof EditFilesInputSchema>;

export class EditFilesTool extends WorktreeToolBase<
  typeof EditFilesInputSchema
> {
  readonly name = "edit_files";
  readonly description =
    "Apply multiple exact search-and-replace patches or write new files in a single turn. Parent directories are created automatically (never call mkdir). Always batch multiple related file writes/patches into one operations array.";
  override readonly readOnly = false;
  readonly inputSchema = EditFilesInputSchema;

  protected formatParsedLabel(args: EditFilesArgs): string {
    return args.operations.map((op) => op.path).join(", ");
  }

  protected override afterMutate(
    args: EditFilesArgs,
    session: ToolSessionState,
  ): void {
    session.invalidatePaths(args.operations.map((op) => op.path));
  }

  protected async run(
    worktreePath: string,
    args: EditFilesArgs,
  ): Promise<string> {
    const logs: string[] = [];
    for (const op of args.operations) {
      const full = resolveSafePath(worktreePath, op.path);
      if (op.mode === "write") {
        const bytes = Buffer.byteLength(op.content, "utf8");
        if (bytes > WORKTREE_LIMITS.maxFileBytes) {
          logs.push(
            `WRITE ERROR in ${op.path}: content exceeds max file size (${bytes} > ${WORKTREE_LIMITS.maxFileBytes} bytes)`,
          );
          continue;
        }
        const jsonError = validateJsonIfRequired(op.path, op.content);
        if (jsonError) {
          logs.push(`WRITE ERROR in ${op.path}: invalid JSON (${jsonError})`);
          continue;
        }
        await Bun.write(full, op.content);
        logs.push(`WRITE OK: ${op.path}`);
      } else {
        const file = Bun.file(full);
        if (!(await file.exists())) {
          logs.push(`PATCH ERROR in ${op.path}: file not found`);
          continue;
        }
        const current = await file.text();
        if (!op.search || !current.includes(op.search)) {
          logs.push(
            `PATCH ERROR in ${op.path}: exact 'search' block not found`,
          );
          continue;
        }
        const updated = current.replace(op.search, () => op.content);
        const bytes = Buffer.byteLength(updated, "utf8");
        if (bytes > WORKTREE_LIMITS.maxFileBytes) {
          logs.push(
            `PATCH ERROR in ${op.path}: resulting file exceeds max file size (${bytes} > ${WORKTREE_LIMITS.maxFileBytes} bytes)`,
          );
          continue;
        }
        const jsonError = validateJsonIfRequired(op.path, updated);
        if (jsonError) {
          logs.push(
            `PATCH ERROR in ${op.path}: resulting file is invalid JSON (${jsonError})`,
          );
          continue;
        }
        await Bun.write(full, updated);
        logs.push(`PATCH OK: ${op.path}`);
      }
    }
    return truncateToLimit(
      logs.join("\n"),
      WORKTREE_LIMITS.maxToolOutputChars,
      "Split edits into smaller batches.",
    );
  }
}

export const editFilesTool = new EditFilesTool();
