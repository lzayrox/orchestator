import { z } from "zod";
import { TaskModeSchema } from "./provider";

export const SubtaskKindSchema = z.enum(["implement", "audit", "synthesis"]);

export type SubtaskKind = z.infer<typeof SubtaskKindSchema>;

export const SubtaskSchema = z.object({
  id: z.string().describe("Unique short slug ID, e.g. 'task-1-auth-schema'"),
  title: z.string().describe("Clear, concise action title"),
  kind: SubtaskKindSchema.default("implement").describe(
    "Task kind: 'implement' for code changes, 'audit' for read-only inspection/analysis, 'synthesis' for consolidating upstream findings",
  ),
  mode: TaskModeSchema.default("write").describe(
    "'read-only' for inspections, audits, questions, or synthesis; 'write' when files must be created or modified",
  ),
  instruction: z
    .string()
    .describe("Detailed technical instructions for the worker agent"),
  targetFiles: z
    .array(z.string())
    .default([])
    .describe(
      "Relative file paths this subtask will inspect (read-only) or create/modify (write)",
    ),
  dependsOn: z
    .array(z.string())
    .default([])
    .describe("IDs of subtasks that must finish before this one starts"),
  recommendedWorker: z
    .string()
    .describe("Provider ID from the available workers list"),
  complexity: z.enum(["low", "medium", "high"]).default("medium"),
});

export type Subtask = z.infer<typeof SubtaskSchema>;

export const ExecutionPlanSchema = z.object({
  goalSummary: z.string(),
  subtasks: z.array(SubtaskSchema).min(1),
});

export type ExecutionPlan = z.infer<typeof ExecutionPlanSchema>;
