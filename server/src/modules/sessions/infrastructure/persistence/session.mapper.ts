import type {
  DoneEvent,
  ExecutionNode,
  ExecutionNodeKind,
  ExecutionNodeStatus,
  ExecutionPlan,
  LogEntryType,
  ProgressLogEntry,
  RouteEvent,
  Session,
  SessionApprovalInfo,
  SessionDetail,
  SessionStatus,
  SessionStrategy,
  SessionTurn,
  SubtaskRun,
  SubtaskStatus,
  TokenUsage,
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

export interface ExecutionNodeRow {
  id: string;
  session_id: string;
  turn_id: string;
  parent_node_id: string | null;
  kind: ExecutionNodeKind;
  depth: number;
  order_index: number;
  title: string;
  subtitle: string | null;
  group_name: string | null;
  model: string | null;
  status: ExecutionNodeStatus;
  error: string | null;
  usage_json: string | null;
  offset_ms: number;
  duration_ms: number | null;
  created_at: number;
  updated_at: number;
}

export interface ExecutionNodePayloadRow {
  node_id: string;
  input_json: string | null;
  output_json: string | null;
  depends_on_json: string | null;
  target_files_json: string | null;
}

export interface ExecutionNodeLogRow {
  id: number;
  node_id: string;
  seq: number;
  type: string;
  text: string;
  source: string | null;
  created_at: number;
}

function safeJsonParse<T>(raw: string | null): T | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

const VALID_LOG_TYPES = new Set<LogEntryType>([
  "think",
  "tool",
  "info",
  "warn",
  "error",
  "output",
]);

function normalizeLogType(raw: string): LogEntryType {
  return VALID_LOG_TYPES.has(raw as LogEntryType)
    ? (raw as LogEntryType)
    : "info";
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

  nodeToDomain(
    row: ExecutionNodeRow,
    payload?: ExecutionNodePayloadRow,
    logRows: ExecutionNodeLogRow[] = [],
  ): ExecutionNode {
    const logEntries: ProgressLogEntry[] = logRows.map((entry) => ({
      type: normalizeLogType(entry.type),
      text: entry.text,
      ...(entry.source ? { source: entry.source } : {}),
      timestamp: entry.created_at,
    }));

    return {
      id: row.id,
      sessionId: row.session_id,
      turnId: row.turn_id,
      parentNodeId: row.parent_node_id,
      kind: row.kind,
      depth: row.depth,
      orderIndex: row.order_index,
      title: row.title,
      subtitle: row.subtitle,
      group: row.group_name,
      model: row.model,
      status: row.status,
      input: safeJsonParse<unknown>(payload?.input_json ?? null) ?? undefined,
      output: safeJsonParse<unknown>(payload?.output_json ?? null) ?? undefined,
      usage: safeJsonParse<TokenUsage>(row.usage_json),
      logEntries,
      error: row.error,
      dependsOn:
        safeJsonParse<string[]>(payload?.depends_on_json ?? null) ?? undefined,
      targetFiles:
        safeJsonParse<string[]>(payload?.target_files_json ?? null) ?? undefined,
      offsetMs: row.offset_ms,
      durationMs: row.duration_ms,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  turnToDomain(
    row: SessionTurnRow,
    subtasks: SubtaskRun[],
    nodes: ExecutionNode[] = [],
  ): SessionTurn {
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
      nodes,
    };
  },

  toDetail(
    sessionRow: SessionRow,
    subtaskRows: SubtaskRunRow[],
    turnRows: SessionTurnRow[] = [],
    nodeRows: ExecutionNodeRow[] = [],
    payloadRows: ExecutionNodePayloadRow[] = [],
    logRows: ExecutionNodeLogRow[] = [],
  ): SessionDetail {
    const session = SessionMapper.toDomain(sessionRow);
    const subtasks = subtaskRows.map(SessionMapper.subtaskToDomain);

    const payloadByNodeId = new Map<string, ExecutionNodePayloadRow>(
      payloadRows.map((p) => [p.node_id, p]),
    );
    const logsByNodeId = new Map<string, ExecutionNodeLogRow[]>();
    for (const log of logRows) {
      const list = logsByNodeId.get(log.node_id) ?? [];
      list.push(log);
      logsByNodeId.set(log.node_id, list);
    }

    const nodes = nodeRows.map((row) =>
      SessionMapper.nodeToDomain(
        row,
        payloadByNodeId.get(row.id),
        logsByNodeId.get(row.id) ?? [],
      ),
    );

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
        nodes,
      };
      return {
        session,
        subtasks,
        turns: [legacyTurn],
        nodes,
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

    const nodesByTurn = new Map<string, ExecutionNode[]>();
    for (const node of nodes) {
      const list = nodesByTurn.get(node.turnId) ?? [];
      list.push(node);
      nodesByTurn.set(node.turnId, list);
    }

    const turns = turnRows.map((row, index) => {
      const attached = subtasksByTurn.get(row.id) ?? [];
      const merged =
        index === 0 && unlinkedSubtasks.length > 0
          ? [...unlinkedSubtasks, ...attached]
          : attached;
      return SessionMapper.turnToDomain(
        row,
        merged,
        nodesByTurn.get(row.id) ?? [],
      );
    });

    return {
      session,
      subtasks,
      turns,
      nodes,
    };
  },
};
