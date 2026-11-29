import type {
  ExecutionPlan,
  Session,
  SessionApprovalInfo,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  SubtaskRun,
  SubtaskStatus,
} from "@orchestrator/shared";

export interface SessionRow {
  id: string;
  user_goal: string;
  repo_path: string;
  strategy: SessionStrategy | null;
  status: SessionStatus;
  plan_json: string | null;
  result_json: string | null;
  approval_json?: string | null;
  error_message: string | null;
  duration_ms: number | null;
  created_at: number;
  updated_at: number;
}

export interface SubtaskRunRow {
  id: string;
  session_id: string;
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
      userGoal: row.user_goal,
      repoPath: row.repo_path,
      strategy: row.strategy,
      status: row.status,
      plan: safeJsonParse<ExecutionPlan>(row.plan_json),
      result: safeJsonParse<unknown>(row.result_json),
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

  toDetail(session: SessionRow, subtasks: SubtaskRunRow[]): SessionDetail {
    return {
      session: SessionMapper.toDomain(session),
      subtasks: subtasks.map(SessionMapper.subtaskToDomain),
    };
  },
};
