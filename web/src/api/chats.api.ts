import type {
  ChatDetail,
  ChatEventMap,
  ChatEventName,
  ChatStreamRequest,
  ChatSummary,
} from "@orchestrator/shared";
import type { ConnectionConfig } from "@/types/connection";
import { requestJson } from "@/api/http";
import { streamSse } from "@/api/sse";

export type ChatEventHandler = <K extends ChatEventName>(
  event: K,
  data: ChatEventMap[K],
) => void;

export interface DeleteChatResponse {
  deleted: boolean;
  chatId: string;
}

export async function fetchChats(
  config: ConnectionConfig,
  limit = 50,
  offset = 0,
): Promise<ChatSummary[]> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  const body = await requestJson<{ chats: ChatSummary[] }>(
    config,
    `/api/v1/chats?${params.toString()}`,
    { errorPrefix: "while querying /api/v1/chats" },
  );
  return body.chats;
}

export async function fetchChatDetail(
  config: ConnectionConfig,
  chatId: string,
): Promise<ChatDetail> {
  return requestJson<ChatDetail>(config, `/api/v1/chats/${chatId}`);
}

export async function deleteChat(
  config: ConnectionConfig,
  chatId: string,
): Promise<DeleteChatResponse> {
  return requestJson<DeleteChatResponse>(config, `/api/v1/chats/${chatId}`, {
    method: "DELETE",
  });
}

export async function streamChat(
  config: ConnectionConfig,
  body: ChatStreamRequest,
  onEvent: ChatEventHandler,
  signal: AbortSignal,
): Promise<void> {
  await streamSse(
    config,
    "/api/v1/chats/stream",
    body,
    (message) => {
      try {
        const payload = JSON.parse(
          message.data,
        ) as ChatEventMap[ChatEventName];
        onEvent(message.event as ChatEventName, payload);
      } catch {
        return;
      }
    },
    signal,
  );
}
