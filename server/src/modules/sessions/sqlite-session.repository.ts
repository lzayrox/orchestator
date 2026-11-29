import type {
  ExecutionPlan,
  Session,
  SessionApprovalInfo,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  SubtaskStatus,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import type { SessionRepository } from "./session.port";
import {
  SessionMapper,
  type SessionRow,
  type SubtaskRunRow,
} from "./session.mapper";
import db from "../../db/init";

const insertSessionStmt = db.query<void, [string, string, string]>(
  "INSERT INTO sessions (id, user_goal, repo_path) VALUES (?, ?, ?);",
);

const updateSessionRouteStmt = db.query<void, [SessionStrategy, string]>(
  "UPDATE sessions SET strategy = ?, updated_at = unixepoch() WHERE id = ?;",
);

const updateSessionPlanStmt = db.query<void, [string, string]>(
  "UPDATE sessions SET plan_json = ?, updated_at = unixepoch() WHERE id = ?;",
);

const updateSessionApprovalStmt = db.query<void, [string | null, string]>(
  "UPDATE sessions SET approval_json = ?, updated_at = unixepoch() WHERE id = ?;",
);

const completeSessionStmt = db.query<
  void,
  [SessionStatus, string | null, number | null, string]
>(
  "UPDATE sessions SET status = ?, result_json = ?, duration_ms = ?, updated_at = unixepoch() WHERE id = ?;",
);

const failSessionStmt = db.query<void, [string, string]>(
  "UPDATE sessions SET status = 'failed', error_message = ?, updated_at = unixepoch() WHERE id = ?;",
);

const upsertSubtaskStartStmt = db.query<
  void,
  [string, string, string, string, string]
>(
  `INSERT INTO subtask_runs (id, session_id, task_id, title, worker_id, status)
   VALUES (?, ?, ?, ?, ?, 'running')
   ON CONFLICT(id) DO UPDATE SET
     worker_id = excluded.worker_id,
     status = 'running',
     updated_at = unixepoch();`,
);

const upsertSubtaskSkippedStmt = db.query<
  void,
  [string, string, string, string, string, string]
>(
  `INSERT INTO subtask_runs (id, session_id, task_id, title, worker_id, status, summary, error, duration_ms)
   VALUES (?, ?, ?, ?, ?, 'failed', 'Skipped due to failed upstream dependency.', ?, 0)
   ON CONFLICT(id) DO UPDATE SET
     status = 'failed',
     summary = 'Skipped due to failed upstream dependency.',
     error = excluded.error,
     duration_ms = 0,
     updated_at = unixepoch();`,
);

const appendSubtaskLogStmt = db.query<void, [string, string]>(
  "UPDATE subtask_runs SET logs = logs || ?, updated_at = unixepoch() WHERE id = ?;",
);

const completeSubtaskStmt = db.query<
  void,
  [SubtaskStatus, string | null, string | null, number | null, string]
>(
  `UPDATE subtask_runs
   SET status = ?, summary = ?, error = ?, duration_ms = ?, updated_at = unixepoch()
   WHERE id = ?;`,
);

const listSessionsStmt = db.query<SessionRow, [number, number]>(
  "SELECT * FROM sessions ORDER BY created_at DESC LIMIT ? OFFSET ?;",
);

const getSessionStmt = db.query<SessionRow, [string]>(
  "SELECT * FROM sessions WHERE id = ?;",
);

const getSubtasksBySessionStmt = db.query<SubtaskRunRow, [string]>(
  "SELECT * FROM subtask_runs WHERE session_id = ? ORDER BY created_at ASC;",
);

const deleteSessionStmt = db.query<void, [string]>(
  "DELETE FROM sessions WHERE id = ?;",
);

function buildSubtaskRunId(sessionId: string, taskId: string): string {
  return `${sessionId}:${taskId}`;
}

export class SqliteSessionRepository implements SessionRepository {
  createSession(id: string, userGoal: string, repoPath: string): void {
    insertSessionStmt.run(id, userGoal, repoPath);
  }

  setRoute(sessionId: string, strategy: SessionStrategy): void {
    updateSessionRouteStmt.run(strategy, sessionId);
  }

  setPlan(sessionId: string, plan: ExecutionPlan): void {
    updateSessionPlanStmt.run(JSON.stringify(plan), sessionId);
  }

  setApproval(sessionId: string, approval: SessionApprovalInfo | null): void {
    updateSessionApprovalStmt.run(
      approval ? JSON.stringify(approval) : null,
      sessionId,
    );
  }

  completeSession(
    sessionId: string,
    result: unknown,
    durationMs: number | null = null,
    status: SessionStatus = "completed",
  ): void {
    completeSessionStmt.run(
      status,
      result === undefined ? null : JSON.stringify(result),
      durationMs,
      sessionId,
    );
  }

  failSession(sessionId: string, errorMessage: string): void {
    failSessionStmt.run(errorMessage, sessionId);
  }

  startSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
  ): void {
    upsertSubtaskStartStmt.run(
      buildSubtaskRunId(sessionId, taskId),
      sessionId,
      taskId,
      title,
      workerId,
    );
  }

  appendSubtaskLog(sessionId: string, taskId: string, chunk: string): void {
    appendSubtaskLogStmt.run(chunk, buildSubtaskRunId(sessionId, taskId));
  }

  completeSubtask(
    sessionId: string,
    taskId: string,
    output: WorkerTaskOutput,
  ): void {
    const status: SubtaskStatus = output.success ? "completed" : "failed";
    completeSubtaskStmt.run(
      status,
      output.summary ?? null,
      output.error ?? null,
      output.durationMs ?? null,
      buildSubtaskRunId(sessionId, taskId),
    );
  }

  skipSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
    reason: string,
  ): void {
    upsertSubtaskSkippedStmt.run(
      buildSubtaskRunId(sessionId, taskId),
      sessionId,
      taskId,
      title,
      workerId,
      reason,
    );
  }

  listSessions(limit = 50, offset = 0): Session[] {
    return listSessionsStmt.all(limit, offset).map(SessionMapper.toDomain);
  }

  getSession(sessionId: string): SessionDetail | null {
    const session = getSessionStmt.get(sessionId);
    if (!session) return null;
    const subtasks = getSubtasksBySessionStmt.all(sessionId);
    return SessionMapper.toDetail(session, subtasks);
  }

  deleteSession(sessionId: string): boolean {
    const existing = getSessionStmt.get(sessionId);
    if (!existing) return false;
    deleteSessionStmt.run(sessionId);
    return true;
  }
}

export const sessionsRepo = new SqliteSessionRepository();
