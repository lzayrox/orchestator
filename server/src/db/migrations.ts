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
