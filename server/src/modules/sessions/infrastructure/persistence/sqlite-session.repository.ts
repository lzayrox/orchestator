import type {
  ExecutionNodeKind,
  ExecutionNodeStatus,
  ExecutionPlan,
  ProgressLogEntry,
  RouteEvent,
  Session,
  SessionApprovalInfo,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  SubtaskStatus,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import type {
  CompleteExecutionNodeInput,
  SessionRepository,
  StartExecutionNodeInput,
} from "../../domain/session.repository";
import {
  SessionMapper,
  type ExecutionNodeLogRow,
  type ExecutionNodePayloadRow,
  type ExecutionNodeRow,
  type SessionRow,
  type SessionTurnRow,
  type SubtaskRunRow,
} from "./session.mapper";
import db from "../../../../db/init";

const insertSessionStmt = db.query<void, [string, string, string]>(
  "INSERT INTO sessions (id, user_goal, repo_path) VALUES (?, ?, ?);",
);

const updateSessionTitleStmt = db.query<void, [string, string]>(
  "UPDATE sessions SET title = ?, updated_at = unixepoch() WHERE id = ?;",
);

const insertTurnStmt = db.query<void, [string, string, number, string]>(
  "INSERT INTO session_turns (id, session_id, turn_index, user_goal) VALUES (?, ?, ?, ?);",
);

const backfillLegacyTurnStmt = db.query<
  void,
  [
    string,
    string,
    number,
    string,
    SessionStrategy | null,
    SessionStatus,
    string | null,
    string | null,
    string | null,
    number | null,
    number,
    number,
  ]
>(
  `INSERT INTO session_turns (
     id, session_id, turn_index, user_goal, strategy, status,
     plan_json, result_json, error_message, duration_ms, created_at, updated_at
   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
);

const countTurnsBySessionStmt = db.query<{ count: number }, [string]>(
  "SELECT COUNT(*) as count FROM session_turns WHERE session_id = ?;",
);

const markSessionRunningStmt = db.query<void, [string]>(
  "UPDATE sessions SET status = 'running', error_message = NULL, updated_at = unixepoch() WHERE id = ?;",
);

const updateSessionRouteStmt = db.query<
  void,
  [SessionStrategy, string | null, string]
>(
  "UPDATE sessions SET strategy = ?, route_json = ?, updated_at = unixepoch() WHERE id = ?;",
);

const updateTurnRouteStmt = db.query<
  void,
  [SessionStrategy, string | null, string]
>(
  "UPDATE session_turns SET strategy = ?, route_json = ?, updated_at = unixepoch() WHERE id = ?;",
);

const updateSessionPlanStmt = db.query<void, [string, string]>(
  "UPDATE sessions SET plan_json = ?, updated_at = unixepoch() WHERE id = ?;",
);

const updateTurnPlanStmt = db.query<void, [string, string]>(
  "UPDATE session_turns SET plan_json = ?, updated_at = unixepoch() WHERE id = ?;",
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

const completeTurnStmt = db.query<
  void,
  [SessionStatus, string | null, number | null, string]
>(
  "UPDATE session_turns SET status = ?, result_json = ?, duration_ms = ?, updated_at = unixepoch() WHERE id = ?;",
);

const failSessionStmt = db.query<void, [string, string]>(
  "UPDATE sessions SET status = 'failed', error_message = ?, updated_at = unixepoch() WHERE id = ?;",
);

const failTurnStmt = db.query<void, [string, string]>(
  "UPDATE session_turns SET status = 'failed', error_message = ?, updated_at = unixepoch() WHERE id = ?;",
);

const upsertSubtaskStartStmt = db.query<
  void,
  [string, string, string | null, string, string, string]
>(
  `INSERT INTO subtask_runs (id, session_id, turn_id, task_id, title, worker_id, status)
   VALUES (?, ?, ?, ?, ?, ?, 'running')
   ON CONFLICT(id) DO UPDATE SET
     worker_id = excluded.worker_id,
     status = 'running',
     updated_at = unixepoch();`,
);

const upsertSubtaskSkippedStmt = db.query<
  void,
  [string, string, string | null, string, string, string, string]
>(
  `INSERT INTO subtask_runs (id, session_id, turn_id, task_id, title, worker_id, status, summary, error, duration_ms)
   VALUES (?, ?, ?, ?, ?, ?, 'failed', 'Skipped due to failed upstream dependency.', ?, 0)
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
  "SELECT * FROM sessions ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?;",
);

const getSessionStmt = db.query<SessionRow, [string]>(
  "SELECT * FROM sessions WHERE id = ?;",
);

const getTurnsBySessionStmt = db.query<SessionTurnRow, [string]>(
  "SELECT * FROM session_turns WHERE session_id = ? ORDER BY turn_index ASC, created_at ASC;",
);

const getSubtasksBySessionStmt = db.query<SubtaskRunRow, [string]>(
  "SELECT * FROM subtask_runs WHERE session_id = ? ORDER BY created_at ASC;",
);

const deleteSessionStmt = db.query<void, [string]>(
  "DELETE FROM sessions WHERE id = ?;",
);

const insertExecutionNodeStmt = db.query<
  void,
  [
    string,
    string,
    string,
    string | null,
    ExecutionNodeKind,
    number,
    number,
    string,
    string | null,
    string | null,
    string | null,
    ExecutionNodeStatus,
    number,
  ]
>(
  `INSERT INTO execution_nodes (
     id, session_id, turn_id, parent_node_id, kind, depth, order_index,
     title, subtitle, group_name, model, status, offset_ms
   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
   ON CONFLICT(id) DO UPDATE SET
     title = excluded.title,
     subtitle = COALESCE(excluded.subtitle, execution_nodes.subtitle),
     group_name = COALESCE(excluded.group_name, execution_nodes.group_name),
     model = COALESCE(excluded.model, execution_nodes.model),
     status = excluded.status,
     updated_at = unixepoch();`,
);

const upsertExecutionNodePayloadInputStmt = db.query<
  void,
  [string, string | null, string | null, string | null]
>(
  `INSERT INTO execution_node_payloads (
     node_id, input_json, depends_on_json, target_files_json
   ) VALUES (?, ?, ?, ?)
   ON CONFLICT(node_id) DO UPDATE SET
     input_json = COALESCE(excluded.input_json, execution_node_payloads.input_json),
     depends_on_json = COALESCE(excluded.depends_on_json, execution_node_payloads.depends_on_json),
     target_files_json = COALESCE(excluded.target_files_json, execution_node_payloads.target_files_json);`,
);

const upsertExecutionNodePayloadOutputStmt = db.query<
  void,
  [string, string | null]
>(
  `INSERT INTO execution_node_payloads (node_id, output_json)
   VALUES (?, ?)
   ON CONFLICT(node_id) DO UPDATE SET
     output_json = excluded.output_json;`,
);

const completeExecutionNodeStmt = db.query<
  void,
  [
    ExecutionNodeStatus,
    number,
    string | null,
    string | null,
    string | null,
    string | null,
    string,
  ]
>(
  `UPDATE execution_nodes
   SET status = ?,
       duration_ms = ?,
       group_name = COALESCE(?, group_name),
       model = COALESCE(?, model),
       usage_json = COALESCE(?, usage_json),
       error = ?,
       updated_at = unixepoch()
   WHERE id = ?;`,
);

const insertExecutionNodeLogStmt = db.query<
  void,
  [string, string, string, string, string | null]
>(
  `INSERT INTO execution_node_logs (node_id, seq, type, text, source)
   VALUES (
     ?,
     COALESCE((SELECT MAX(seq) + 1 FROM execution_node_logs WHERE node_id = ?), 1),
     ?,
     ?,
     ?
   );`,
);

const getExecutionNodesBySessionStmt = db.query<ExecutionNodeRow, [string]>(
  "SELECT * FROM execution_nodes WHERE session_id = ? ORDER BY order_index ASC, created_at ASC;",
);

const getExecutionNodePayloadsBySessionStmt = db.query<
  ExecutionNodePayloadRow,
  [string]
>(
  `SELECT p.* FROM execution_node_payloads p
   INNER JOIN execution_nodes n ON n.id = p.node_id
   WHERE n.session_id = ?;`,
);

const getExecutionNodeLogsBySessionStmt = db.query<
  ExecutionNodeLogRow,
  [string]
>(
  `SELECT l.* FROM execution_node_logs l
   INNER JOIN execution_nodes n ON n.id = l.node_id
   WHERE n.session_id = ?
   ORDER BY l.node_id ASC, l.seq ASC;`,
);

function buildSubtaskRunId(
  sessionId: string,
  taskId: string,
  turnId?: string,
): string {
  return turnId ? `${turnId}:${taskId}` : `${sessionId}:${taskId}`;
}

export class SqliteSessionRepository implements SessionRepository {
  createSession(id: string, userGoal: string, repoPath: string): void {
    insertSessionStmt.run(id, userGoal, repoPath);
  }

  setTitle(sessionId: string, title: string): void {
    updateSessionTitleStmt.run(title, sessionId);
  }

  startNode(node: StartExecutionNodeInput): void {
    insertExecutionNodeStmt.run(
      node.id,
      node.sessionId,
      node.turnId,
      node.parentNodeId,
      node.kind,
      node.depth,
      node.orderIndex,
      node.title,
      node.subtitle ?? null,
      node.group ?? null,
      node.model ?? null,
      node.status ?? "running",
      node.offsetMs,
    );

    if (
      node.input !== undefined ||
      node.dependsOn !== undefined ||
      node.targetFiles !== undefined
    ) {
      upsertExecutionNodePayloadInputStmt.run(
        node.id,
        node.input !== undefined ? JSON.stringify(node.input) : null,
        node.dependsOn !== undefined ? JSON.stringify(node.dependsOn) : null,
        node.targetFiles !== undefined ? JSON.stringify(node.targetFiles) : null,
      );
    }
  }

  appendNodeLog(nodeId: string, entry: ProgressLogEntry): void {
    insertExecutionNodeLogStmt.run(
      nodeId,
      nodeId,
      entry.type,
      entry.text,
      entry.source ?? null,
    );
  }

  completeNode(nodeId: string, update: CompleteExecutionNodeInput): void {
    completeExecutionNodeStmt.run(
      update.status,
      update.durationMs,
      update.group ?? null,
      update.model ?? null,
      update.usage ? JSON.stringify(update.usage) : null,
      update.error ?? null,
      nodeId,
    );
    if (update.output !== undefined) {
      upsertExecutionNodePayloadOutputStmt.run(
        nodeId,
        JSON.stringify(update.output),
      );
    }
  }

  createTurn(
    sessionId: string,
    turnId: string,
    turnIndex: number,
    userGoal: string,
  ): void {
    if (turnIndex > 1) {
      const existingCount = countTurnsBySessionStmt.get(sessionId)?.count ?? 0;
      if (existingCount === 0) {
        const legacy = getSessionStmt.get(sessionId);
        if (legacy) {
          backfillLegacyTurnStmt.run(
            `${sessionId}:turn-1`,
            sessionId,
            1,
            legacy.user_goal,
            legacy.strategy,
            legacy.status,
            legacy.plan_json,
            legacy.result_json,
            legacy.error_message,
            legacy.duration_ms,
            legacy.created_at,
            legacy.updated_at,
          );
        }
      }
    }
    insertTurnStmt.run(turnId, sessionId, turnIndex, userGoal);
    markSessionRunningStmt.run(sessionId);
  }

  setRoute(
    sessionId: string,
    strategy: SessionStrategy,
    turnId?: string,
    route?: RouteEvent | null,
  ): void {
    const serialized = route ? JSON.stringify(route) : null;
    updateSessionRouteStmt.run(strategy, serialized, sessionId);
    if (turnId) {
      updateTurnRouteStmt.run(strategy, serialized, turnId);
    }
  }

  setPlan(sessionId: string, plan: ExecutionPlan, turnId?: string): void {
    const serialized = JSON.stringify(plan);
    updateSessionPlanStmt.run(serialized, sessionId);
    if (turnId) {
      updateTurnPlanStmt.run(serialized, turnId);
    }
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
    turnId?: string,
  ): void {
    const serialized = result === undefined ? null : JSON.stringify(result);
    completeSessionStmt.run(status, serialized, durationMs, sessionId);
    if (turnId) {
      completeTurnStmt.run(status, serialized, durationMs, turnId);
    }
  }

  failSession(
    sessionId: string,
    errorMessage: string,
    turnId?: string,
  ): void {
    failSessionStmt.run(errorMessage, sessionId);
    if (turnId) {
      failTurnStmt.run(errorMessage, turnId);
    }
  }

  startSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
    turnId?: string,
  ): void {
    upsertSubtaskStartStmt.run(
      buildSubtaskRunId(sessionId, taskId, turnId),
      sessionId,
      turnId ?? null,
      taskId,
      title,
      workerId,
    );
  }

  appendSubtaskLog(
    sessionId: string,
    taskId: string,
    chunk: string,
    turnId?: string,
  ): void {
    appendSubtaskLogStmt.run(
      chunk,
      buildSubtaskRunId(sessionId, taskId, turnId),
    );
  }

  completeSubtask(
    sessionId: string,
    taskId: string,
    output: WorkerTaskOutput,
    turnId?: string,
  ): void {
    const status: SubtaskStatus = output.success ? "completed" : "failed";
    completeSubtaskStmt.run(
      status,
      output.summary ?? null,
      output.error ?? null,
      output.durationMs ?? null,
      buildSubtaskRunId(sessionId, taskId, turnId),
    );
  }

  skipSubtask(
    sessionId: string,
    taskId: string,
    title: string,
    workerId: string,
    reason: string,
    turnId?: string,
  ): void {
    upsertSubtaskSkippedStmt.run(
      buildSubtaskRunId(sessionId, taskId, turnId),
      sessionId,
      turnId ?? null,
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
    const turns = getTurnsBySessionStmt.all(sessionId);
    const subtasks = getSubtasksBySessionStmt.all(sessionId);
    const nodes = getExecutionNodesBySessionStmt.all(sessionId);
    const payloads = getExecutionNodePayloadsBySessionStmt.all(sessionId);
    const logs = getExecutionNodeLogsBySessionStmt.all(sessionId);
    return SessionMapper.toDetail(
      session,
      subtasks,
      turns,
      nodes,
      payloads,
      logs,
    );
  }

  deleteSession(sessionId: string): boolean {
    const existing = getSessionStmt.get(sessionId);
    if (!existing) return false;
    deleteSessionStmt.run(sessionId);
    return true;
  }
}

export const sessionsRepo = new SqliteSessionRepository();
