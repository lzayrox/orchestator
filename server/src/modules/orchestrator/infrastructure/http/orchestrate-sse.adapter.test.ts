import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { streamOrchestrateSSE } from "./orchestrate-sse.adapter";

describe("streamOrchestrateSSE", () => {
  test("sets anti-buffering headers and emits sequential SSE event ids", async () => {
    const app = new Hono();
    app.get("/stream", (c) =>
      streamOrchestrateSSE(
        c,
        async (emit) => {
          await emit("session", {
            sessionId: "sess-1",
            turnId: "turn-1",
            turnIndex: 1,
            timestamp: 123,
          });
          await emit("done", {
            sessionId: "sess-1",
            strategy: "direct-answer",
            success: true,
            answer: "ok",
            group: "test",
            model: "demo",
            durationMs: 10,
          });
        },
        60_000,
      ),
    );

    const res = await app.request("/stream");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-cache, no-transform");
    expect(res.headers.get("X-Accel-Buffering")).toBe("no");

    const body = await res.text();
    expect(body).toContain("id: 1\n");
    expect(body).toContain("event: session\n");
    expect(body).toContain("id: 2\n");
    expect(body).toContain("event: done\n");
  });

  test("emits error event with captured sessionId when handler throws", async () => {
    const app = new Hono();
    app.get("/fail", (c) =>
      streamOrchestrateSSE(
        c,
        async (emit) => {
          await emit("session", {
            sessionId: "sess-err",
            turnId: "turn-1",
            turnIndex: 1,
            timestamp: 123,
          });
          throw new Error("boom");
        },
        60_000,
      ),
    );

    const res = await app.request("/fail");
    const body = await res.text();
    expect(body).toContain("event: error\n");
    expect(body).toContain('"sessionId":"sess-err"');
    expect(body).toContain('"message":"boom"');
  });

  test("triggers abort signal when request signal aborts", async () => {
    const app = new Hono();
    let aborted = false;

    app.get("/abort", (c) =>
      streamOrchestrateSSE(
        c,
        async (_emit, signal) => {
          aborted = signal.aborted;
        },
        60_000,
      ),
    );

    const controller = new AbortController();
    controller.abort();
    const res = await app.request("/abort", { signal: controller.signal });
    await res.text();
    expect(aborted).toBe(true);
  });
});
