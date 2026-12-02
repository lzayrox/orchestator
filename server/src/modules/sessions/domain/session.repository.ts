import type {
  ExecutionPlan,
  RouteEvent,
  Session,
  SessionApprovalInfo,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  WorkerTaskOutput,
} from "@orchestrator/shared";

export interface SessionRepository {
  createSession(id: string, userGoal: string, repoPath: string): void;
  setTitle?(sessionId: string, title: string): void;
  createTurn?(
    sessionId: string,
    turnId: string,
    turnIndex: number,
    userGoal: string,
  ): void;
  setRoute(
    sessionId: string,
    strategy: SessionStrategy,
    turnId?: string,
    route?: RouteEvent | null,
  ): void;
  setPlan(sessionId: string, plan: ExecutionPlan, turnId?: string): void;
  setApproval(sessionId: string, approval: SessionApprovalInfo | null): void;
  completeSession(
    sessionId: string,
    result: unknown,
    durationMs?: number | null,
    status?: SessionStatus,
    turnId?: string,
  ): void;
  failSession(
    sessionId: string,
    errorMessage: string,
    turnId?: string,
  ): void;
  startSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
    turnId?: string,
  ): void;
  appendSubtaskLog(
    sessionId: string,
    taskId: string,
    chunk: string,
    turnId?: string,
  ): void;
  completeSubtask(
    sessionId: string,
    taskId: string,
    output: WorkerTaskOutput,
    turnId?: string,
  ): void;
  skipSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
    reason: string,
    turnId?: string,
  ): void;
  listSessions(limit?: number, offset?: number): Session[];
  getSession(sessionId: string): SessionDetail | null;
  deleteSession(sessionId: string): boolean;
}
