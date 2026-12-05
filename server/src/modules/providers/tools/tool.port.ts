import { z } from "zod";
import type { ToolSessionState } from "./tool-session";

export interface ToolExecutionResult {
  output: string;
  warning?: string;
}

export interface WorktreeToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly readOnly: boolean;
  readonly inputSchema: z.ZodType;
  formatLabel(rawArgs: Record<string, unknown>): string;
  execute(
    worktreePath: string,
    rawArgs: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<string>;
  executeWithSession(
    worktreePath: string,
    rawArgs: Record<string, unknown>,
    session?: ToolSessionState,
    signal?: AbortSignal,
  ): Promise<ToolExecutionResult>;
}

function canonicalSerialize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalSerialize).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalSerialize(v)}`)
    .join(",")}}`;
}

export abstract class WorktreeToolBase<TSchema extends z.ZodType>
  implements WorktreeToolDefinition
{
  abstract readonly name: string;
  abstract readonly description: string;
  readonly readOnly: boolean = true;
  abstract readonly inputSchema: TSchema;

  protected abstract formatParsedLabel(args: z.infer<TSchema>): string;

  protected abstract run(
    worktreePath: string,
    args: z.infer<TSchema>,
    signal?: AbortSignal,
  ): Promise<string>;

  protected buildDedupeKey(args: z.infer<TSchema>): string | null {
    if (!this.readOnly) return null;
    return `${this.name}:${canonicalSerialize(args)}`;
  }

  protected formatDuplicateMessage(args: z.infer<TSchema>): string {
    return `Already executed identical ${this.name}(${this.formatParsedLabel(args)}) in an earlier turn with no intervening file edits. Use the previous output instead of repeating this call.`;
  }

  protected afterMutate(_args: z.infer<TSchema>, session: ToolSessionState): void {
    session.invalidateReadOnlyCache();
  }

  protected async executeInSession(
    worktreePath: string,
    args: z.infer<TSchema>,
    session: ToolSessionState | undefined,
    signal?: AbortSignal,
  ): Promise<ToolExecutionResult> {
    if (!session) {
      return { output: await this.run(worktreePath, args, signal) };
    }

    const dedupeKey = this.buildDedupeKey(args);
    if (dedupeKey && session.hasExecutedCall(dedupeKey)) {
      return {
        output: this.formatDuplicateMessage(args),
        warning: `skipped redundant ${this.name}(${this.formatParsedLabel(args)})`,
      };
    }

    const output = await this.run(worktreePath, args, signal);
    if (dedupeKey && !signal?.aborted && !output.startsWith("ERROR:")) {
      session.recordCall(dedupeKey);
    }
    if (!this.readOnly && !signal?.aborted) {
      this.afterMutate(args, session);
    }
    return { output };
  }

  formatLabel(rawArgs: Record<string, unknown>): string {
    const parsed = this.inputSchema.safeParse(rawArgs);
    if (!parsed.success) {
      const preview = JSON.stringify(rawArgs).slice(0, 80);
      return `${this.name}(invalid: ${preview})`;
    }
    return `${this.name}(${this.formatParsedLabel(parsed.data)})`;
  }

  async executeWithSession(
    worktreePath: string,
    rawArgs: Record<string, unknown>,
    session?: ToolSessionState,
    signal?: AbortSignal,
  ): Promise<ToolExecutionResult> {
    const parsed = this.inputSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return {
        output: `ERROR: Invalid arguments for ${this.name}: ${JSON.stringify(z.flattenError(parsed.error))}`,
      };
    }
    try {
      return await this.executeInSession(worktreePath, parsed.data, session, signal);
    } catch (err) {
      return {
        output: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async execute(
    worktreePath: string,
    rawArgs: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<string> {
    const result = await this.executeWithSession(
      worktreePath,
      rawArgs,
      undefined,
      signal,
    );
    return result.output;
  }
}
