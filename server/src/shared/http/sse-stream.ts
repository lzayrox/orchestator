import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type {
  OrchestrateEventMap,
  OrchestrateEventName,
  OrchestrateEventSink,
} from "@orchestrator/shared";

const DEFAULT_HEARTBEAT_INTERVAL_MS = 20_000;

export function streamOrchestrateSSE(
  c: Context,
  handler: (emit: OrchestrateEventSink, signal: AbortSignal) => Promise<void>,
  heartbeatIntervalMs: number = DEFAULT_HEARTBEAT_INTERVAL_MS,
) {
  return streamSSE(c, async (stream) => {
    let writeQueue: Promise<void> = Promise.resolve();
    let closed = false;
    let currentSessionId = "";

    const abortController = new AbortController();
    const triggerAbort = () => {
      closed = true;
      if (!abortController.signal.aborted) {
        abortController.abort(new Error("Client disconnected"));
      }
    };

    stream.onAbort(triggerAbort);
    const reqSignal = c.req.raw.signal;
    if (reqSignal.aborted) {
      triggerAbort();
    } else {
      reqSignal.addEventListener("abort", triggerAbort, { once: true });
    }

    const emit: OrchestrateEventSink = <K extends OrchestrateEventName>(
      event: K,
      data: OrchestrateEventMap[K],
    ) => {
      if (event === "session") {
        currentSessionId = (data as OrchestrateEventMap["session"]).sessionId;
      }
      const next = writeQueue.then(async () => {
        if (closed) return;
        await stream.writeSSE({ event, data: JSON.stringify(data) });
      });
      writeQueue = next.catch(() => {});
      return next;
    };

    const heartbeat = setInterval(() => {
      void emit("ping", { timestamp: Date.now() });
    }, heartbeatIntervalMs);

    try {
      await handler(emit, abortController.signal);
      await writeQueue;
    } catch (err) {
      if (!closed) {
        const message =
          err instanceof Error ? err.message : String(err);
        await emit("error", { sessionId: currentSessionId, message });
        await writeQueue;
      }
    } finally {
      closed = true;
      clearInterval(heartbeat);
      reqSignal.removeEventListener("abort", triggerAbort);
    }
  });
}
