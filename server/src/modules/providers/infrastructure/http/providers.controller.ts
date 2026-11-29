import { Hono } from "hono";
import type { ProviderRegistry } from "../../registry";

function parseOptionalBool(value: string | undefined): boolean | undefined {
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

export function createProvidersController(registry: ProviderRegistry): Hono {
  const router = new Hono();

  router.get("/", async (c) => {
    const group = c.req.query("group");
    const available = parseOptionalBool(c.req.query("available"));
    const canPlan = parseOptionalBool(c.req.query("canPlan"));
    const canWork = parseOptionalBool(c.req.query("canWork"));

    const all = await registry.listAll();
    const providers = all.filter((entry) => {
      if (group && entry.group !== group) return false;
      if (available !== undefined && entry.available !== available) {
        return false;
      }
      if (canPlan !== undefined && entry.capabilities.canPlan !== canPlan) {
        return false;
      }
      if (canWork !== undefined && entry.capabilities.canWork !== canWork) {
        return false;
      }
      return true;
    });

    return c.json({ providers });
  });

  router.get("/groups", async (c) => {
    const groups = await registry.listGroups();
    return c.json({ groups });
  });

  router.get("/groups/:id", async (c) => {
    const group = await registry.getGroupSummary(c.req.param("id"));
    if (!group) {
      return c.json({ error: "Provider group not found" }, 404);
    }
    return c.json({ group });
  });

  return router;
}
