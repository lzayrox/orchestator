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
