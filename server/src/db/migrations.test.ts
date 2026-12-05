import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { getSchemaVersion, MIGRATIONS, runMigrations } from "./migrations";

describe("SQLite schema migrations (PRAGMA user_version)", () => {
  test("migrates a fresh database to the latest version and is idempotent", () => {
    const db = new Database(":memory:");
    expect(getSchemaVersion(db)).toBe(0);

    const latestVersion = MIGRATIONS[MIGRATIONS.length - 1]!.version;
    expect(runMigrations(db)).toBe(latestVersion);
    expect(getSchemaVersion(db)).toBe(latestVersion);

    expect(runMigrations(db)).toBe(latestVersion);

    const tables = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name;",
      )
      .all()
      .map((row) => row.name);

    expect(tables).toContain("sessions");
    expect(tables).toContain("session_turns");
    expect(tables).toContain("subtask_runs");
    expect(tables).toContain("execution_nodes");
    expect(tables).toContain("execution_node_payloads");
    expect(tables).toContain("execution_node_logs");
    db.close();
  });

  test("backfills existing session_turns and subtask_runs into normalized execution_nodes in v5", () => {
    const db = new Database(":memory:");
    const preV5 = MIGRATIONS.filter((m) => m.version <= 4);
    expect(runMigrations(db, preV5)).toBe(4);

    db.run(
      "INSERT INTO sessions (id, user_goal, repo_path, strategy, status) VALUES ('s-bf', 'Audit', '/tmp/r', 'full-dag', 'completed');",
    );
    db.run(
      "INSERT INTO session_turns (id, session_id, turn_index, user_goal, strategy, status, route_json, plan_json) VALUES ('t-bf', 's-bf', 1, 'Audit', 'full-dag', 'completed', '{\"strategy\":\"full-dag\"}', '{\"goalSummary\":\"Audit\",\"subtasks\":[]}');",
    );
    db.run(
      "INSERT INTO subtask_runs (id, session_id, turn_id, task_id, title, worker_id, status, summary, logs, duration_ms) VALUES ('t-bf:sub-1', 's-bf', 't-bf', 'sub-1', 'Inspect core', 'odu:gpt-oss-120b', 'completed', 'All clean', '[INFO]: ok\\n', 420);",
    );

    expect(runMigrations(db)).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);

    const nodes = db
      .query<{ id: string; kind: string; parent_node_id: string | null; depth: number }, []>(
        "SELECT id, kind, parent_node_id, depth FROM execution_nodes WHERE session_id = 's-bf' ORDER BY order_index ASC;",
      )
      .all();

    expect(nodes.map((n) => n.kind)).toEqual(["primary", "route", "plan", "subtask"]);
    expect(nodes[0]?.parent_node_id).toBeNull();
    expect(nodes[3]?.parent_node_id).toBe(nodes[0]?.id);

    const payload = db
      .query<{ output_json: string | null }, []>(
        "SELECT output_json FROM execution_node_payloads WHERE node_id = 't-bf:sub-1';",
      )
      .get();
    expect(payload?.output_json).toContain("All clean");

    const logs = db
      .query<{ text: string }, []>(
        "SELECT text FROM execution_node_logs WHERE node_id = 't-bf:sub-1';",
      )
      .all();
    expect(logs.length).toBe(1);
    db.close();
  });

  test("upgrades a legacy unversioned database without losing existing rows", () => {
    const db = new Database(":memory:");
    db.run(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_goal TEXT NOT NULL,
        repo_path TEXT NOT NULL,
        strategy TEXT,
        status TEXT NOT NULL DEFAULT 'completed',
        plan_json TEXT,
        result_json TEXT,
        error_message TEXT,
        duration_ms INTEGER,
        created_at INTEGER NOT NULL DEFAULT (unixepoch()),
        updated_at INTEGER NOT NULL DEFAULT (unixepoch())
      );
    `);
    db.run(`
      CREATE TABLE subtask_runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        title TEXT NOT NULL,
        worker_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'completed',
        summary TEXT,
        error TEXT,
        logs TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER,
        created_at INTEGER NOT NULL DEFAULT (unixepoch()),
        updated_at INTEGER NOT NULL DEFAULT (unixepoch())
      );
    `);
    db.run(
      "INSERT INTO sessions (id, user_goal, repo_path) VALUES ('legacy-1', 'Old goal', '/tmp/repo');",
    );

    const latestVersion = MIGRATIONS[MIGRATIONS.length - 1]!.version;
    expect(runMigrations(db)).toBe(latestVersion);

    const preserved = db
      .query<{ id: string; user_goal: string }, []>(
        "SELECT id, user_goal FROM sessions WHERE id = 'legacy-1';",
      )
      .get();
    expect(preserved).toEqual({ id: "legacy-1", user_goal: "Old goal" });

    const subtaskCols = db
      .query<{ name: string }, []>("PRAGMA table_info(subtask_runs);")
      .all()
      .map((c) => c.name);
    expect(subtaskCols).toContain("turn_id");
    db.close();
  });
});
