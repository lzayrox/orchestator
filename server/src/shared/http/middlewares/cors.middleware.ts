import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";

const LOCALHOST_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export function resolveAllowedOrigin(
  origin: string,
  corsOriginEnv: string | undefined = process.env.CORS_ORIGIN,
): string | undefined {
  const configured = (corsOriginEnv ?? "")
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

export function createCorsMiddleware(
  corsOriginEnv?: string,
): MiddlewareHandler {
  return cors({
    origin: (origin) => resolveAllowedOrigin(origin, corsOriginEnv),
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Authorization", "Content-Type"],
  });
}
