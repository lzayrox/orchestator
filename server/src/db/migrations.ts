import type { Database } from "bun:sqlite";

export interface Migration {
  version: number;
  name: string;
  up: (db: Database) => void;
}

function hasColumn(db: Database, table: string, column: string): boolean {
  const columns = db
    .query<{ name: string }, []>(`PRAGMA table_info(${table});`)
    .all();
  return columns.some((col) => col.name === column);
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial_sessions_and_subtasks",
    up: (db) => {
      db.run(`
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_goal TEXT NOT NULL,
          repo_path TEXT NOT NULL,
          strategy TEXT CHECK (strategy IN ('direct-answer', 'single-worker', 'full-dag')),
          status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'awaiting_approval', 'completed', 'failed')),
          plan_json TEXT,
          result_json TEXT,
          approval_json TEXT,
          error_message TEXT,
          duration_ms INTEGER,
          created_at INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
      `);

      if (!hasColumn(db, "sessions", "approval_json")) {
        db.run("ALTER TABLE sessions ADD COLUMN approval_json TEXT;");
      }

      db.run(`
        CREATE TABLE IF NOT EXISTS subtask_runs (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          task_id TEXT NOT NULL,
          title TEXT NOT NULL,
          worker_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
          summary TEXT,
          error TEXT,
          logs TEXT NOT NULL DEFAULT '',
          duration_ms INTEGER,
          created_at INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
      `);

      db.run(
        "CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON sessions(created_at DESC);",
      );
      db.run(
        "CREATE INDEX IF NOT EXISTS idx_subtask_runs_session ON subtask_runs(session_id);",
      );
      db.run(
        "CREATE INDEX IF NOT EXISTS idx_subtask_runs_worker ON subtask_runs(worker_id);",
      );
    },
  },
  {
    version: 2,
    name: "multi_turn_session_turns",
    up: (db) => {
      db.run(`
        CREATE TABLE IF NOT EXISTS session_turns (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          turn_index INTEGER NOT NULL,
          user_goal TEXT NOT NULL,
          strategy TEXT CHECK (strategy IN ('direct-answer', 'single-worker', 'full-dag')),
          status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'awaiting_approval', 'completed', 'failed')),
          plan_json TEXT,
          result_json TEXT,
          error_message TEXT,
          duration_ms INTEGER,
          created_at INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
      `);

      if (!hasColumn(db, "subtask_runs", "turn_id")) {
        db.run("ALTER TABLE subtask_runs ADD COLUMN turn_id TEXT;");
      }

      db.run(
        "CREATE INDEX IF NOT EXISTS idx_session_turns_session ON session_turns(session_id, turn_index ASC);",
      );
      db.run(
        "CREATE INDEX IF NOT EXISTS idx_subtask_runs_turn ON subtask_runs(turn_id);",
      );
    },
  },
  {
    version: 3,
    name: "add_session_title",
    up: (db) => {
      if (!hasColumn(db, "sessions", "title")) {
        db.run("ALTER TABLE sessions ADD COLUMN title TEXT;");
      }
    },
  },
  {
    version: 4,
    name: "add_route_json",
    up: (db) => {
      if (!hasColumn(db, "sessions", "route_json")) {
        db.run("ALTER TABLE sessions ADD COLUMN route_json TEXT;");
      }
      if (!hasColumn(db, "session_turns", "route_json")) {
        db.run("ALTER TABLE session_turns ADD COLUMN route_json TEXT;");
      }
    },
  },
  {
    version: 5,
    name: "normalized_execution_nodes",
    up: (db) => {
      db.run(`
        CREATE TABLE IF NOT EXISTS execution_nodes (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          turn_id TEXT NOT NULL,
          parent_node_id TEXT REFERENCES execution_nodes(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('primary','route','plan','direct-answer','subtask','verify','repair','synthesis')),
          depth INTEGER NOT NULL DEFAULT 0,
          order_index INTEGER NOT NULL DEFAULT 0,
          title TEXT NOT NULL,
          subtitle TEXT,
          group_name TEXT,
          model TEXT,
          status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('pending','running','completed','failed','skipped')),
          error TEXT,
          usage_json TEXT,
          offset_ms INTEGER NOT NULL DEFAULT 0,
          duration_ms INTEGER,
          created_at INTEGER NOT NULL DEFAULT (unixepoch()),
          updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
      `);

      db.run(`
        CREATE TABLE IF NOT EXISTS execution_node_payloads (
          node_id TEXT PRIMARY KEY REFERENCES execution_nodes(id) ON DELETE CASCADE,
          input_json TEXT,
          output_json TEXT,
          depends_on_json TEXT,
          target_files_json TEXT
        );
      `);

      db.run(`
        CREATE TABLE IF NOT EXISTS execution_node_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          node_id TEXT NOT NULL REFERENCES execution_nodes(id) ON DELETE CASCADE,
          seq INTEGER NOT NULL,
          type TEXT NOT NULL,
          text TEXT NOT NULL,
          source TEXT,
          created_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
      `);

      db.run(
        "CREATE INDEX IF NOT EXISTS idx_execution_nodes_session ON execution_nodes(session_id, order_index ASC, created_at ASC);",
      );
      db.run(
        "CREATE INDEX IF NOT EXISTS idx_execution_nodes_turn ON execution_nodes(turn_id, order_index ASC, created_at ASC);",
      );
      db.run(
        "CREATE INDEX IF NOT EXISTS idx_execution_node_logs_node ON execution_node_logs(node_id, seq ASC);",
      );

      const legacyTurns = db
        .query<
          {
            id: string;
            session_id: string;
            turn_index: number;
            user_goal: string;
            strategy: string | null;
            status: string;
            route_json: string | null;
            plan_json: string | null;
            duration_ms: number | null;
            created_at: number;
            updated_at: number;
          },
          []
        >("SELECT id, session_id, turn_index, user_goal, strategy, status, route_json, plan_json, duration_ms, created_at, updated_at FROM session_turns;")
        .all();

      const insertNode = db.query(
        `INSERT OR IGNORE INTO execution_nodes (
          id, session_id, turn_id, parent_node_id, kind, depth, order_index,
          title, subtitle, group_name, model, status, error, usage_json,
          offset_ms, duration_ms, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      );
      const insertPayload = db.query(
        `INSERT OR IGNORE INTO execution_node_payloads (
          node_id, input_json, output_json, depends_on_json, target_files_json
        ) VALUES (?, ?, ?, ?, ?);`,
      );
      const insertLog = db.query(
        `INSERT INTO execution_node_logs (node_id, seq, type, text, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?);`,
      );

      for (const turn of legacyTurns) {
        const primaryId = `${turn.id}:primary`;
        const primaryStatus =
          turn.status === "failed"
            ? "failed"
            : turn.status === "running"
              ? "running"
              : "completed";
        insertNode.run(
          primaryId,
          turn.session_id,
          turn.id,
          null,
          "primary",
          0,
          0,
          turn.strategy ? `Execution · ${turn.strategy}` : "Execution",
          `turn-${turn.turn_index}`,
          null,
          null,
          primaryStatus,
          null,
          null,
          0,
          turn.duration_ms,
          turn.created_at,
          turn.updated_at,
        );

        let orderIndex = 1;
        if (turn.route_json) {
          const routeNodeId = `${turn.id}:route`;
          insertNode.run(
            routeNodeId,
            turn.session_id,
            turn.id,
            primaryId,
            "route",
            1,
            orderIndex++,
            `Route · ${turn.strategy ?? "auto"}`,
            null,
            null,
            null,
            "completed",
            null,
            null,
            0,
            0,
            turn.created_at,
            turn.updated_at,
          );
          insertPayload.run(routeNodeId, null, turn.route_json, null, null);
        }

        if (turn.plan_json) {
          const planNodeId = `${turn.id}:plan`;
          insertNode.run(
            planNodeId,
            turn.session_id,
            turn.id,
            primaryId,
            "plan",
            1,
            orderIndex++,
            "Plan",
            null,
            null,
            null,
            "completed",
            null,
            null,
            0,
            0,
            turn.created_at,
            turn.updated_at,
          );
          insertPayload.run(planNodeId, null, turn.plan_json, null, null);
        }

        const subtasks = db
          .query<
            {
              id: string;
              task_id: string;
              title: string;
              worker_id: string;
              status: string;
              summary: string | null;
              error: string | null;
              logs: string;
              duration_ms: number | null;
              created_at: number;
              updated_at: number;
            },
            [string]
          >("SELECT id, task_id, title, worker_id, status, summary, error, logs, duration_ms, created_at, updated_at FROM subtask_runs WHERE turn_id = ? ORDER BY created_at ASC;")
          .all(turn.id);

        for (const sub of subtasks) {
          const [group, ...modelParts] = sub.worker_id.split(":");
          const model = modelParts.length > 0 ? modelParts.join(":") : null;
          const kind = sub.task_id.startsWith("verify-")
            ? "verify"
            : sub.task_id.startsWith("synthesis-")
              ? "synthesis"
              : "subtask";
          insertNode.run(
            sub.id,
            turn.session_id,
            turn.id,
            primaryId,
            kind,
            1,
            orderIndex++,
            sub.title,
            sub.task_id,
            group || null,
            model,
            sub.status,
            sub.error,
            null,
            Math.max(0, sub.created_at - turn.created_at),
            sub.duration_ms,
            sub.created_at,
            sub.updated_at,
          );
          if (sub.summary !== null) {
            insertPayload.run(
              sub.id,
              null,
              JSON.stringify({
                success: sub.status === "completed",
                summary: sub.summary,
              }),
              null,
              null,
            );
          }
          if (sub.logs) {
            insertLog.run(sub.id, 1, "info", sub.logs, null, sub.created_at);
          }
        }
      }
    },
  },
  {
    version: 6,
    name: "create_chats_tables",
    up(db) {
      db.run(`
        CREATE TABLE IF NOT EXISTS chats (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          model_id TEXT NOT NULL,
          reasoning_effort TEXT,
          system_prompt TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
      db.run(`
        CREATE TABLE IF NOT EXISTS chat_messages (
          id TEXT PRIMARY KEY,
          chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          thinking TEXT,
          model_id TEXT,
          reasoning_effort TEXT,
          duration_ms INTEGER,
          usage_json TEXT,
          created_at INTEGER NOT NULL
        );
      `);
      db.run(
        "CREATE INDEX IF NOT EXISTS idx_chat_messages_chat_created ON chat_messages(chat_id, created_at);",
      );
      db.run(
        "CREATE INDEX IF NOT EXISTS idx_chats_updated ON chats(updated_at DESC);",
      );
    },
  },
];

export function getSchemaVersion(db: Database): number {
  const row = db
    .query<{ user_version: number }, []>("PRAGMA user_version;")
    .get();
  return row?.user_version ?? 0;
}

export function runMigrations(
  db: Database,
  migrations: readonly Migration[] = MIGRATIONS,
): number {
  let currentVersion = getSchemaVersion(db);
  const pending = [...migrations]
    .filter((m) => m.version > currentVersion)
    .sort((a, b) => a.version - b.version);

  for (const migration of pending) {
    const apply = db.transaction(() => {
      migration.up(db);
      db.run(`PRAGMA user_version = ${migration.version};`);
    });
    apply();
    currentVersion = migration.version;
  }

  return currentVersion;
}
