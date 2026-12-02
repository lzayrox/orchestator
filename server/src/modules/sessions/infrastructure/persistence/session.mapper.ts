import type {
  DoneEvent,
  ExecutionPlan,
  RouteEvent,
  Session,
  SessionApprovalInfo,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  SessionTurn,
  SubtaskRun,
  SubtaskStatus,
} from "@orchestrator/shared";

export interface SessionRow {
  id: string;
  title?: string | null;
  user_goal: string;
  repo_path: string;
  strategy: SessionStrategy | null;
  route_json?: string | null;
  status: SessionStatus;
  plan_json: string | null;
  result_json: string | null;
  approval_json?: string | null;
  error_message: string | null;
  duration_ms: number | null;
  created_at: number;
  updated_at: number;
}

export interface SessionTurnRow {
  id: string;
  session_id: string;
  turn_index: number;
  user_goal: string;
  strategy: SessionStrategy | null;
  route_json?: string | null;
  status: SessionStatus;
  plan_json: string | null;
  result_json: string | null;
  error_message: string | null;
  duration_ms: number | null;
  created_at: number;
  updated_at: number;
}

export interface SubtaskRunRow {
  id: string;
  session_id: string;
  turn_id?: string | null;
  task_id: string;
  title: string;
  worker_id: string;
  status: SubtaskStatus;
  summary: string | null;
  error: string | null;
  logs: string;
  duration_ms: number | null;
  created_at: number;
  updated_at: number;
}

function safeJsonParse<T>(raw: string | null): T | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export const SessionMapper = {
  toDomain(row: SessionRow): Session {
    return {
      id: row.id,
      title: row.title ?? null,
      userGoal: row.user_goal,
      repoPath: row.repo_path,
      strategy: row.strategy,
      route: safeJsonParse<RouteEvent>(row.route_json ?? null),
      status: row.status,
      plan: safeJsonParse<ExecutionPlan>(row.plan_json),
      result: safeJsonParse<DoneEvent>(row.result_json),
      approval: safeJsonParse<SessionApprovalInfo>(row.approval_json ?? null),
      errorMessage: row.error_message,
      durationMs: row.duration_ms,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  subtaskToDomain(row: SubtaskRunRow): SubtaskRun {
    return {
      id: row.id,
      sessionId: row.session_id,
      turnId: row.turn_id ?? null,
      taskId: row.task_id,
      title: row.title,
      workerId: row.worker_id,
      status: row.status,
      summary: row.summary,
      error: row.error,
      logs: row.logs,
      durationMs: row.duration_ms,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  turnToDomain(row: SessionTurnRow, subtasks: SubtaskRun[]): SessionTurn {
    return {
      id: row.id,
      sessionId: row.session_id,
      turnIndex: row.turn_index,
      userGoal: row.user_goal,
      strategy: row.strategy,
      route: safeJsonParse<RouteEvent>(row.route_json ?? null),
      status: row.status,
      plan: safeJsonParse<ExecutionPlan>(row.plan_json),
      result: safeJsonParse<DoneEvent>(row.result_json),
      errorMessage: row.error_message,
      durationMs: row.duration_ms,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      subtasks,
    };
  },

  toDetail(
    sessionRow: SessionRow,
    subtaskRows: SubtaskRunRow[],
    turnRows: SessionTurnRow[] = [],
  ): SessionDetail {
    const session = SessionMapper.toDomain(sessionRow);
    const subtasks = subtaskRows.map(SessionMapper.subtaskToDomain);

    if (turnRows.length === 0) {
      const legacyTurn: SessionTurn = {
        id: `${session.id}:turn-1`,
        sessionId: session.id,
        turnIndex: 1,
        userGoal: session.userGoal,
        strategy: session.strategy,
        route: session.route ?? null,
        status: session.status,
        plan: session.plan,
        result: session.result,
        errorMessage: session.errorMessage,
        durationMs: session.durationMs,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        subtasks,
      };
      return {
        session,
        subtasks,
        turns: [legacyTurn],
      };
    }

    const subtasksByTurn = new Map<string, SubtaskRun[]>();
    const unlinkedSubtasks: SubtaskRun[] = [];

    for (const sub of subtasks) {
      if (sub.turnId) {
        const list = subtasksByTurn.get(sub.turnId) ?? [];
        list.push(sub);
        subtasksByTurn.set(sub.turnId, list);
      } else {
        unlinkedSubtasks.push(sub);
      }
    }

    const turns = turnRows.map((row, index) => {
      const attached = subtasksByTurn.get(row.id) ?? [];
      const merged =
        index === 0 && unlinkedSubtasks.length > 0
          ? [...unlinkedSubtasks, ...attached]
          : attached;
      return SessionMapper.turnToDomain(row, merged);
    });

    return {
      session,
      subtasks,
      turns,
    };
  },
};
