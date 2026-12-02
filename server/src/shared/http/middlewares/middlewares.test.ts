import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { createApiAuthMiddleware } from "./api-auth.middleware";
import { createBodyLimitMiddleware } from "./body-limit.middleware";
import {
  createCorsMiddleware,
  resolveAllowedOrigin,
} from "./cors.middleware";

describe("HTTP middlewares", () => {
  test("resolveAllowedOrigin permits localhost, wildcard, and explicit origins while rejecting unknown ones", () => {
    expect(resolveAllowedOrigin("http://localhost:5173", "")).toBe(
      "http://localhost:5173",
    );
    expect(resolveAllowedOrigin("http://127.0.0.1:3000", "")).toBe(
      "http://127.0.0.1:3000",
    );
    expect(
      resolveAllowedOrigin("https://app.example.com", "https://app.example.com"),
    ).toBe("https://app.example.com");
    expect(resolveAllowedOrigin("https://any.example.com", "*")).toBe(
      "https://any.example.com",
    );
    expect(resolveAllowedOrigin("https://evil.example.com", "")).toBeUndefined();
  });

  test("createCorsMiddleware sets Access-Control-Allow-Origin for allowed origins", async () => {
    const app = new Hono();
    app.use("*", createCorsMiddleware("https://allowed.example.com"));
    app.get("/ping", (c) => c.json({ ok: true }));

    const allowed = await app.request("/ping", {
      headers: { Origin: "https://allowed.example.com" },
    });
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://allowed.example.com",
    );

    const blocked = await app.request("/ping", {
      headers: { Origin: "https://blocked.example.com" },
    });
    expect(blocked.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  test("createBodyLimitMiddleware rejects payloads exceeding maxSize with 413", async () => {
    const app = new Hono();
    app.use("*", createBodyLimitMiddleware(16));
    app.post("/echo", async (c) => c.json({ text: await c.req.text() }));

    const okRes = await app.request("/echo", {
      method: "POST",
      body: "hello",
    });
    expect(okRes.status).toBe(200);

    const tooLargeRes = await app.request("/echo", {
      method: "POST",
      body: "x".repeat(64),
    });
    expect(tooLargeRes.status).toBe(413);
    expect(await tooLargeRes.json()).toEqual({ error: "Payload too large" });
  });

  test("createApiAuthMiddleware enforces Bearer token when configured", async () => {
    const previousToken = process.env.API_TOKEN;
    delete process.env.API_TOKEN;

    try {
      const app = new Hono();
      app.use("*", createApiAuthMiddleware("secret-token"));
      app.get("/secure", (c) => c.json({ ok: true }));

      const unauthorized = await app.request("/secure");
      expect(unauthorized.status).toBe(401);
      expect(await unauthorized.json()).toEqual({ error: "Unauthorized" });

      const authorized = await app.request("/secure", {
        headers: { Authorization: "Bearer secret-token" },
      });
      expect(authorized.status).toBe(200);
      expect(await authorized.json()).toEqual({ ok: true });
    } finally {
      if (previousToken !== undefined) {
        process.env.API_TOKEN = previousToken;
      }
    }
  });
});
