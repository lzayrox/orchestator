import { z } from "zod";

export interface WorktreeToolSpec<TSchema extends z.ZodType> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: TSchema;
  formatLabel(args: z.infer<TSchema>): string;
  execute(worktreePath: string, args: z.infer<TSchema>): Promise<string>;
}

export interface WorktreeToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodType;
  formatLabel(rawArgs: Record<string, unknown>): string;
  execute(
    worktreePath: string,
    rawArgs: Record<string, unknown>,
  ): Promise<string>;
}

export function defineWorktreeTool<TSchema extends z.ZodType>(
  spec: WorktreeToolSpec<TSchema>,
): WorktreeToolDefinition {
  return {
    name: spec.name,
    description: spec.description,
    inputSchema: spec.inputSchema,
    formatLabel(rawArgs: Record<string, unknown>): string {
      const parsed = spec.inputSchema.safeParse(rawArgs);
      if (!parsed.success) {
        const preview = JSON.stringify(rawArgs).slice(0, 80);
        return `${spec.name}(invalid: ${preview})`;
      }
      return `${spec.name}(${spec.formatLabel(parsed.data)})`;
    },
    async execute(
      worktreePath: string,
      rawArgs: Record<string, unknown>,
    ): Promise<string> {
      const parsed = spec.inputSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return `ERROR: Invalid arguments for ${spec.name}: ${JSON.stringify(z.flattenError(parsed.error))}`;
      }
      try {
        return await spec.execute(worktreePath, parsed.data);
      } catch (err) {
        return `ERROR: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  };
}
