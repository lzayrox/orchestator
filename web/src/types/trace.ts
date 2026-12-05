import type {
  ExecutionNodeKind,
  ExecutionNodeStatus,
  ProgressLogEntry,
  TokenUsage,
} from "@orchestrator/shared";

export type SpanKind = ExecutionNodeKind;

export type SpanStatus = ExecutionNodeStatus;

export interface TraceSpan {
  id: string;
  parentId?: string | null;
  depth?: number;
  orderIndex?: number;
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
