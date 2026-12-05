import type { ProgressLogEntry } from "./progress-log";
import type { TokenUsage } from "./provider";

export type ExecutionNodeKind =
  | "primary"
  | "route"
  | "plan"
  | "direct-answer"
  | "subtask"
  | "verify"
  | "repair"
  | "synthesis";

export type ExecutionNodeStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped";

export interface ExecutionNode {
  id: string;
  sessionId: string;
  turnId: string;
  parentNodeId: string | null;
  kind: ExecutionNodeKind;
  depth: number;
  orderIndex: number;
  title: string;
  subtitle?: string | null;
  group?: string | null;
  model?: string | null;
  status: ExecutionNodeStatus;
  input?: unknown;
  output?: unknown;
  usage?: TokenUsage | null;
  logEntries: ProgressLogEntry[];
  error?: string | null;
  dependsOn?: string[];
  targetFiles?: string[];
  offsetMs: number;
  durationMs: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface NodeStartEvent {
  id: string;
  sessionId: string;
  turnId: string;
  parentNodeId: string | null;
  kind: ExecutionNodeKind;
  depth: number;
  orderIndex: number;
  title: string;
  subtitle?: string | null;
  group?: string | null;
  model?: string | null;
  status?: ExecutionNodeStatus;
  input?: unknown;
  dependsOn?: string[];
  targetFiles?: string[];
  offsetMs: number;
}

export interface NodeProgressEvent {
  nodeId: string;
  entry: ProgressLogEntry;
}

export interface NodeCompleteEvent {
  nodeId: string;
  status: "completed" | "failed" | "skipped";
  durationMs: number;
  group?: string | null;
  model?: string | null;
  output?: unknown;
  usage?: TokenUsage | null;
  error?: string | null;
}
