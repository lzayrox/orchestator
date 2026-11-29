import type {
  DoneEvent,
  OrchestrateEventMap,
  OrchestrateEventName,
  PlanEvent,
  ProgressLogEntry,
  ProviderCapabilities,
  RouteEvent,
  SessionStrategy,
  TokenUsage,
} from "@orchestrator/shared";

export interface ConnectionConfig {
  apiUrl: string;
  apiToken: string;
}

export interface ProviderOption {
  id: string;
  group: string;
  model: string;
  kind: "api" | "cli";
  capabilities: ProviderCapabilities;
  available: boolean;
}

export interface OrchestrateRequest {
  userGoal: string;
  repoPath: string;
  routerId?: string;
  plannerId?: string;
  isolateWithoutGit?: boolean;
  requireApproval?: boolean;
}

export type LoggedEvent = {
  [K in OrchestrateEventName]: {
    seq: number;
    event: K;
    data: OrchestrateEventMap[K];
    receivedAt: number;
    elapsedMs: number;
  };
}[OrchestrateEventName];

export type RunStatus =
  | "idle"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "aborted";

export type SpanKind =
  | "route"
  | "plan"
  | "direct-answer"
  | "subtask"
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

export interface RunState {
  status: RunStatus;
  request: OrchestrateRequest | null;
  sessionId: string | null;
  strategy: SessionStrategy | null;
  startedAt: number | null;
  durationMs: number | null;
  totalUsage: TokenUsage | null;
  routeEvent: RouteEvent | null;
  planEvent: PlanEvent | null;
  doneEvent: DoneEvent | null;
  errorMessage: string | null;
  spans: TraceSpan[];
  events: LoggedEvent[];
}
