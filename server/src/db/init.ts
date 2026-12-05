import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { runMigrations } from "./migrations";

const dbPath = process.env.ORCHESTRATOR_DB_PATH ?? "data/orchestrator.db";
mkdirSync(dirname(dbPath), { recursive: true });
const db = new Database(dbPath, { create: true });

db.run("PRAGMA journal_mode = WAL;");
db.run("PRAGMA foreign_keys = ON;");
db.run("PRAGMA busy_timeout = 5000;");

runMigrations(db);

export function recoverInterruptedSessions(database: Database = db): void {
  database.run(
    "UPDATE sessions SET status = 'failed', error_message = COALESCE(error_message, 'Interrupted by server restart.'), updated_at = unixepoch() WHERE status = 'running';",
  );
  database.run(
    "UPDATE session_turns SET status = 'failed', error_message = COALESCE(error_message, 'Interrupted by server restart.'), updated_at = unixepoch() WHERE status = 'running';",
  );
  database.run(
    "UPDATE execution_nodes SET status = 'failed', error = COALESCE(error, 'Interrupted by server restart.'), updated_at = unixepoch() WHERE status = 'running';",
  );
}

export default db;
