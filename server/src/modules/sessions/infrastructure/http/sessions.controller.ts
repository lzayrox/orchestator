import { Hono } from "hono";
import { mapDomainErrorToHttp } from "../../../../shared/http/http-error.mapper";
import type { SessionUseCases } from "../../application/session.usecases";

export function createSessionsController(useCases: SessionUseCases): Hono {
  const router = new Hono();

  router.get("/", (c) => {
    const limit = Number(c.req.query("limit") ?? 50);
    const offset = Number(c.req.query("offset") ?? 0);
    return c.json({ sessions: useCases.list(limit, offset) });
  });

  router.get("/:id", (c) => {
    try {
      return c.json(useCases.getById(c.req.param("id")));
    } catch (err) {
      const mapped = mapDomainErrorToHttp(err);
      return c.json(mapped.body, mapped.status);
    }
  });

  router.get("/:id/diff", async (c) => {
    try {
      const diff = await useCases.getDiff(c.req.param("id"));
      return c.json(diff);
    } catch (err) {
      const mapped = mapDomainErrorToHttp(err);
      return c.json(mapped.body, mapped.status);
    }
  });

  router.post("/:id/approve", async (c) => {
    try {
      const result = await useCases.approve(c.req.param("id"));
      return c.json(result);
    } catch (err) {
      const mapped = mapDomainErrorToHttp(err);
      return c.json(mapped.body, mapped.status);
    }
  });

  router.post("/:id/reject", async (c) => {
    try {
      const result = await useCases.reject(c.req.param("id"));
      return c.json(result);
    } catch (err) {
      const mapped = mapDomainErrorToHttp(err);
      return c.json(mapped.body, mapped.status);
    }
  });

  router.delete("/:id", async (c) => {
    try {
      const result = await useCases.delete(c.req.param("id"));
      return c.json(result);
    } catch (err) {
      const mapped = mapDomainErrorToHttp(err);
      return c.json(mapped.body, mapped.status);
    }
  });

  return router;
}
