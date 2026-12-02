import type { MiddlewareHandler } from "hono";

export function createApiAuthMiddleware(
  fallbackToken?: string,
): MiddlewareHandler {
  return async (c, next) => {
    const apiToken = process.env.API_TOKEN?.trim() || fallbackToken;
    if (apiToken && c.req.header("Authorization") !== `Bearer ${apiToken}`) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    await next();
  };
}
