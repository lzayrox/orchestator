import type {
  ExecutionPlan,
  Session,
  SessionApprovalInfo,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  WorkerTaskOutput,
} from "@orchestrator/shared";

export interface SessionRepository {
  createSession(id: string, userGoal: string, repoPath: string): void;
  setRoute(sessionId: string, strategy: SessionStrategy): void;
  setPlan(sessionId: string, plan: ExecutionPlan): void;
  setApproval(sessionId: string, approval: SessionApprovalInfo | null): void;
  completeSession(
    sessionId: string,
    result: unknown,
    durationMs?: number | null,
    status?: SessionStatus,
  ): void;
  failSession(sessionId: string, errorMessage: string): void;
  startSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
  ): void;
  appendSubtaskLog(sessionId: string, taskId: string, chunk: string): void;
  completeSubtask(
    sessionId: string,
    taskId: string,
    output: WorkerTaskOutput,
  ): void;
  skipSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
    reason: string,
  ): void;
  listSessions(limit?: number, offset?: number): Session[];
  getSession(sessionId: string): SessionDetail | null;
  deleteSession(sessionId: string): boolean;
}
