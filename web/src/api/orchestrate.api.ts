import type {
  OrchestrateEventMap,
  OrchestrateEventName,
} from "@orchestrator/shared";
import type { ConnectionConfig } from "@/types/connection";
import type { OrchestrateRequest } from "@/types/orchestrate";
import { streamSse } from "@/api/sse";

export type OrchestrateEventHandler = <K extends OrchestrateEventName>(
  event: K,
  data: OrchestrateEventMap[K],
) => void;

export async function streamOrchestrate(
  config: ConnectionConfig,
  body: OrchestrateRequest,
  onEvent: OrchestrateEventHandler,
  signal: AbortSignal,
): Promise<void> {
  await streamSse(
    config,
    "/api/v1/orchestrate",
    body,
    (message) => {
      try {
        const payload = JSON.parse(
          message.data,
        ) as OrchestrateEventMap[OrchestrateEventName];
        onEvent(message.event as OrchestrateEventName, payload);
      } catch {
        return;
      }
    },
    signal,
  );
}
