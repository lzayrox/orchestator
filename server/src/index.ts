import { Hono } from "hono";
import { cors } from "hono/cors";
import { resolveServerBindConfig } from "./config/security";
import { createOrchestratorModule } from "./modules/orchestrator/orchestrator.module";
import { createProvidersModule } from "./modules/providers/providers.module";
import { createSessionsModule } from "./modules/sessions/sessions.module";

const bindConfig = resolveServerBindConfig();
const providersModule = createProvidersModule();
const orchestratorModule = createOrchestratorModule();
const sessionsModule = createSessionsModule();

const app = new Hono();
app.use("*", cors());

app.get("/health", (c) => c.json({ status: "ok" }));

const v1 = new Hono();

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

console.log(
  `Orchestrator server listening on http://${bindConfig.hostname}:${bindConfig.port}`,
);

export default {
  port: bindConfig.port,
  hostname: bindConfig.hostname,
  idleTimeout: 255,
  fetch: app.fetch,
};
