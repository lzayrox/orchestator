import type {
  OrchestrateEventMap,
  OrchestrateEventName,
} from "@orchestrator/shared";

export interface OrchestrateRequest {
  sessionId?: string;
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
