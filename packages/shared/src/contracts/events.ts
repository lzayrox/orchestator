import type { TokenUsage, WorkerTaskOutput } from "./provider";
import type { ExecutionPlan } from "./subtask";
import type { SessionStrategy } from "./session";

export type RouteCategory =
  | "question"
  | "bugfix"
  | "feature"
  | "refactor"
  | "docs";

export interface SessionStartedEvent {
  sessionId: string;
  turnId?: string;
  turnIndex?: number;
  timestamp: number;
}

export interface RouteEvent {
  id?: string;
  title?: string;
  strategy: SessionStrategy;
  category: RouteCategory;
  complexity?: "low" | "medium" | "high";
  language?: string;
  recommendedWorker: string;
  targetFiles: string[];
  reasoning: string;
  group: string;
  model: string;
  durationMs: number;
  usage?: TokenUsage;
}

export interface PlanEvent extends ExecutionPlan {
  source: "router" | "planner";
  group: string;
  model: string;
  durationMs: number;
  usage?: TokenUsage;
}

export interface TaskStartEvent {
  taskId: string;
  title: string;
  group: string;
  model: string;
}

export type LogEntryType =
  | "think"
  | "tool"
  | "info"
  | "warn"
  | "error"
  | "output";

export interface ProgressLogEntry {
  type: LogEntryType;
  text: string;
  timestamp?: number;
  source?: string;
}

export function formatProgressLogEntry(entry: ProgressLogEntry): string {
  return `[${entry.type.toUpperCase()}]: ${entry.text}\n`;
}

export interface TaskProgressEvent {
  taskId: string;
  entry: ProgressLogEntry;
}

export interface TaskCompleteEvent {
  taskId: string;
  result: WorkerTaskOutput;
}

export interface TaskSkippedEvent {
  taskId: string;
  title: string;
  reason: string;
  failedDependencies: string[];
  group: string;
  model: string;
}

export type DoneEvent =
  | {
      sessionId: string;
      strategy: "direct-answer";
      success: true;
      answer: string;
      group: string;
      model: string;
      durationMs: number;
      usage?: TokenUsage;
    }
  | {
      sessionId: string;
      strategy: "single-worker" | "full-dag";
      success: boolean;
      awaitingApproval?: boolean;
      changedFiles?: string[];
      results: Record<string, WorkerTaskOutput>;
      durationMs: number;
      usage?: TokenUsage;
    };

export interface ErrorEvent {
  sessionId: string;
  message: string;
}

export interface PingEvent {
  timestamp: number;
}

export interface OrchestrateEventMap {
  session: SessionStartedEvent;
  route: RouteEvent;
  plan: PlanEvent;
  "task:start": TaskStartEvent;
  "task:progress": TaskProgressEvent;
  "task:complete": TaskCompleteEvent;
  "task:skipped": TaskSkippedEvent;
  done: DoneEvent;
  error: ErrorEvent;
  ping: PingEvent;
}

export type OrchestrateEventName = keyof OrchestrateEventMap;

export type OrchestrateEventSink = <K extends OrchestrateEventName>(
  event: K,
  data: OrchestrateEventMap[K],
) => Promise<void>;
