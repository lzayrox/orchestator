import type {
  DoneEvent,
  PlanEvent,
  RouteEvent,
  SessionStrategy,
  TokenUsage,
} from "@orchestrator/shared";
import type { LoggedEvent, OrchestrateRequest } from "@/types/orchestrate";
import type { TraceSpan } from "@/types/trace";

export type RunStatus =
  | "idle"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "aborted";

export interface CompletedTurnView {
  id: string;
  turnIndex: number;
  userGoal: string;
  status: RunStatus;
  strategy: SessionStrategy | null;
  durationMs: number | null;
  totalUsage: TokenUsage | null;
  doneEvent: DoneEvent | null;
  errorMessage: string | null;
  spans: TraceSpan[];
  events: LoggedEvent[];
}

export interface RunState {
  status: RunStatus;
  request: OrchestrateRequest | null;
  sessionId: string | null;
  sessionTitle: string | null;
  activeTurnId: string | null;
  activeTurnIndex: number;
  previousTurns: CompletedTurnView[];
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
