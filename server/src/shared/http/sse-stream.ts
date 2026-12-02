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
  const response = streamSSE(c, async (stream) => {
    let writeQueue: Promise<void> = Promise.resolve();
    let closed = false;
    let currentSessionId = "";
    let eventId = 0;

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
      if (closed) {
        return Promise.resolve();
      }

      const next = writeQueue.then(async () => {
        if (closed) return;
        try {
          eventId += 1;
          await stream.writeSSE({
            id: String(eventId),
            event,
            data: JSON.stringify(data),
          });
        } catch {
          triggerAbort();
        }
      });
      writeQueue = next;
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
        const message = err instanceof Error ? err.message : String(err);
        await emit("error", { sessionId: currentSessionId, message });
        await writeQueue;
      }
    } finally {
      closed = true;
      clearInterval(heartbeat);
      reqSignal.removeEventListener("abort", triggerAbort);
    }
  });

  response.headers.set("Cache-Control", "no-cache, no-transform");
  response.headers.set("X-Accel-Buffering", "no");
  return response;
}
