import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const dbPath = process.env.ORCHESTRATOR_DB_PATH ?? "data/orchestrator.db";
mkdirSync(dirname(dbPath), { recursive: true });
const db = new Database(dbPath, { create: true });

db.run("PRAGMA journal_mode = WAL;");
db.run("PRAGMA foreign_keys = ON;");
db.run("PRAGMA busy_timeout = 5000;");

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

const sessionColumns = db
  .query<{ name: string }, []>("PRAGMA table_info(sessions);")
  .all();
if (!sessionColumns.some((col) => col.name === "approval_json")) {
  db.run("ALTER TABLE sessions ADD COLUMN approval_json TEXT;");
}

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

db.run(`
  CREATE TABLE IF NOT EXISTS subtask_runs (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    turn_id TEXT,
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

const subtaskColumns = db
  .query<{ name: string }, []>("PRAGMA table_info(subtask_runs);")
  .all();
if (!subtaskColumns.some((col) => col.name === "turn_id")) {
  db.run("ALTER TABLE subtask_runs ADD COLUMN turn_id TEXT;");
}

db.run(
  "CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON sessions(created_at DESC);",
);
db.run(
  "CREATE INDEX IF NOT EXISTS idx_session_turns_session ON session_turns(session_id, turn_index ASC);",
);
db.run(
  "CREATE INDEX IF NOT EXISTS idx_subtask_runs_session ON subtask_runs(session_id);",
);
db.run(
  "CREATE INDEX IF NOT EXISTS idx_subtask_runs_turn ON subtask_runs(turn_id);",
);
db.run(
  "CREATE INDEX IF NOT EXISTS idx_subtask_runs_worker ON subtask_runs(worker_id);",
);

export default db;
