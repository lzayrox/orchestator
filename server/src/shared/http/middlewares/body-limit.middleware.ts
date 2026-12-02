import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

export function createBodyLimitMiddleware(
  maxSize: number = DEFAULT_MAX_BODY_BYTES,
): MiddlewareHandler {
  return bodyLimit({
    maxSize,
    onError: (c) => c.json({ error: "Payload too large" }, 413),
  });
}
