import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { resolveServerBindConfig } from "./config/security";
import db from "./db/init";
import { createOrchestratorModule } from "./modules/orchestrator/orchestrator.module";
import { createProvidersModule } from "./modules/providers/providers.module";
import { createSessionsModule } from "./modules/sessions/sessions.module";
import { sessionsRepo } from "./modules/sessions/sqlite-session.repository";

const MAX_BODY_BYTES = 1024 * 1024;
const LOCALHOST_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function resolveAllowedOrigin(origin: string): string | undefined {
  const configured = (process.env.CORS_ORIGIN ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (configured.includes("*")) {
    return origin;
  }
  if (configured.includes(origin)) {
    return origin;
  }
  if (LOCALHOST_ORIGIN_RE.test(origin)) {
    return origin;
  }
  return undefined;
}

const bindConfig = resolveServerBindConfig();
const providersModule = createProvidersModule();
const orchestratorModule = createOrchestratorModule({
  sessions: sessionsRepo,
});
const sessionsModule = createSessionsModule({
  sessions: sessionsRepo,
});

const app = new Hono();
app.use(
  "*",
  cors({
    origin: (origin) => resolveAllowedOrigin(origin),
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Authorization", "Content-Type"],
  }),
);

app.get("/health", (c) => c.json({ status: "ok" }));

const v1 = new Hono();

v1.use(
  "*",
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: "Payload too large" }, 413),
  }),
);

v1.use("*", async (c, next) => {
  const apiToken = process.env.API_TOKEN?.trim() || bindConfig.apiToken;
  if (apiToken && c.req.header("Authorization") !== `Bearer ${apiToken}`) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

v1.route("/providers", providersModule.routes);
v1.route("/orchestrate", orchestratorModule.routes);
v1.route("/sessions", sessionsModule.routes);

app.route("/api/v1", v1);

let shuttingDown = false;
function handleShutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    db.close();
  } catch {
    return;
  }
  process.exit(0);
}

process.on("SIGINT", handleShutdown);
process.on("SIGTERM", handleShutdown);

console.log(
  `Orchestrator server listening on http://${bindConfig.hostname}:${bindConfig.port}`,
);

export default {
  port: bindConfig.port,
  hostname: bindConfig.hostname,
  idleTimeout: 255,
  fetch: app.fetch,
};
