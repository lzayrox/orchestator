import type { ProgressLogEntry, TokenUsage } from "@orchestrator/shared";

export type SpanKind =
  | "route"
  | "plan"
  | "direct-answer"
  | "subtask"
  | "verify"
  | "synthesis";

export type SpanStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped";

export interface TraceSpan {
  id: string;
  kind: SpanKind;
  title: string;
  subtitle?: string;
  group?: string;
  model?: string;
  status: SpanStatus;
  offsetMs: number;
  durationMs: number | null;
  usage?: TokenUsage;
  dependsOn?: string[];
  targetFiles?: string[];
  input: unknown;
  output: unknown;
  logs?: string;
  logEntries?: ProgressLogEntry[];
  error?: string;
  raw: unknown;
}
