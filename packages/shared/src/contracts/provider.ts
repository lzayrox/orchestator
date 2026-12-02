import { z } from "zod";

export const ProviderRoleSchema = z.enum([
  "code",
  "audit",
  "reasoning",
  "synthesis",
  "vision",
]);

export type ProviderRole = z.infer<typeof ProviderRoleSchema>;

export const StrengthTierSchema = z.enum(["fast", "balanced", "strong"]);

export type StrengthTier = z.infer<typeof StrengthTierSchema>;

export const TaskModeSchema = z.enum(["read-only", "write"]);

export type TaskMode = z.infer<typeof TaskModeSchema>;

export const SubtaskKindSchema = z.enum(["implement", "audit", "synthesis"]);

export type SubtaskKind = z.infer<typeof SubtaskKindSchema>;

export const ProviderCapabilitiesSchema = z.object({
  canPlan: z.boolean(),
  canWork: z.boolean(),
  editsFilesNatively: z.boolean(),
  supportsVision: z.boolean().default(false),
  costTier: z.enum(["free", "subscription", "paid"]),
  maxConcurrency: z.number().int().min(1).default(3),
  roles: z.array(ProviderRoleSchema).default([]),
  strengthTier: StrengthTierSchema.default("balanced"),
  priority: z.number().int().optional(),
});

export type ProviderCapabilities = z.infer<typeof ProviderCapabilitiesSchema>;

export const WorkerTaskInputSchema = z.object({
  taskId: z.string(),
  instruction: z.string(),
  worktreePath: z.string(),
  targetFiles: z.array(z.string()).default([]),
  mode: TaskModeSchema.default("write"),
  taskKind: SubtaskKindSchema.optional(),
  allowCommands: z.boolean().optional(),
  maxToolSteps: z.number().int().min(1).optional(),
  systemContext: z.string().optional(),
  model: z.string().optional(),
  timeoutMs: z.number().default(180_000),
});

export type WorkerTaskInput = z.infer<typeof WorkerTaskInputSchema>;

export const TokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  thinkingTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative(),
});

export type TokenUsage = z.infer<typeof TokenUsageSchema>;

export const WorkerTaskOutputSchema = z.object({
  success: z.boolean(),
  summary: z.string(),
  group: z.string(),
  model: z.string(),
  durationMs: z.number(),
  usage: TokenUsageSchema.optional(),
  rawLogs: z.string().optional(),
  error: z.string().optional(),
});

export type WorkerTaskOutput = z.infer<typeof WorkerTaskOutputSchema>;
