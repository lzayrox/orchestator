import { Hono } from "hono";
import { resolveServerBindConfig } from "./config/security";
import db, { recoverInterruptedSessions } from "./db/init";
import { createChatsModule } from "./modules/chats/chats.module";
import { createOrchestratorModule } from "./modules/orchestrator/orchestrator.module";
import { createProvidersModule } from "./modules/providers/providers.module";
import { sessionsRepo } from "./modules/sessions/infrastructure/persistence/sqlite-session.repository";
import { createSessionsModule } from "./modules/sessions/sessions.module";
import { mountControllers } from "./shared/http/controller.decorators";
import { mapDomainErrorToHttp } from "./shared/http/http-error.mapper";
import { createApiAuthMiddleware } from "./shared/http/middlewares/api-auth.middleware";
import { createBodyLimitMiddleware } from "./shared/http/middlewares/body-limit.middleware";
import { createCorsMiddleware } from "./shared/http/middlewares/cors.middleware";

const bindConfig = resolveServerBindConfig();
recoverInterruptedSessions();
const providersModule = createProvidersModule();
const orchestratorModule = createOrchestratorModule({
  sessions: sessionsRepo,
});
const sessionsModule = createSessionsModule({
  sessions: sessionsRepo,
});
const chatsModule = createChatsModule();

const app = new Hono();
app.onError((err, c) => {
  const mapped = mapDomainErrorToHttp(err);
  return c.json(mapped.body, mapped.status);
});
app.use("*", createCorsMiddleware());

app.get("/health", (c) => c.json({ status: "ok" }));

const v1 = new Hono();
v1.use("*", createBodyLimitMiddleware());
v1.use("*", createApiAuthMiddleware(bindConfig.apiToken));

mountControllers(v1, [
  providersModule.controller,
  orchestratorModule.controller,
  sessionsModule.controller,
  chatsModule.controller,
]);

app.route("/api/v1", v1);

let shuttingDown = false;
function handleShutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    db.close();
  } catch (err) {
    console.error("[shutdown] Failed to close database:", err);
    process.exit(1);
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
