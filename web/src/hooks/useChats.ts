import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ChatDetail,
  ChatMessage,
  ChatReasoningEffort,
  ChatSummary,
  TokenUsage,
} from "@orchestrator/shared";
import {
  deleteChat,
  fetchChatDetail,
  fetchChats,
  streamChat,
} from "@/api/chats.api";
import type { ConnectionConfig } from "@/types/connection";
import type { ProviderOption } from "@/types/provider";

export interface LocalChatMessage extends ChatMessage {
  tokensPerSecond?: number;
}

export interface UseChatsParams {
  config: ConnectionConfig;
  providers: ProviderOption[];
  onChatCreated?: (chatId: string) => void;
}

export function useChats({
  config,
  providers,
  onChatCreated,
}: UseChatsParams) {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatsLoading, setChatsLoading] = useState(false);
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState<string>("New chat");
  const [openingChatId, setOpeningChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<LocalChatMessage[]>([]);
  const [modelId, setModelId] = useState<string>("");
  const [reasoningEffort, setReasoningEffort] = useState<
    ChatReasoningEffort | ""
  >("");
  const [temporary, setTemporary] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [streamingContent, setStreamingContent] = useState("");
  const [streamingThinking, setStreamingThinking] = useState("");
  const [streamingModelId, setStreamingModelId] = useState<string | null>(null);
  const [streamingEffort, setStreamingEffort] = useState<
    ChatReasoningEffort | undefined
  >(undefined);

  const abortRef = useRef<AbortController | null>(null);
  const onChatCreatedRef = useRef(onChatCreated);
  onChatCreatedRef.current = onChatCreated;

  useEffect(() => {
    if (modelId) return;
    const apiProviders = providers.filter(
      (p) => p.kind === "api" && p.available,
    );
    const preferred =
      apiProviders.find((p) => p.model.includes("gpt-oss-120b")) ??
      apiProviders[0];
    if (preferred) {
      setModelId(preferred.id);
    }
  }, [modelId, providers]);

  const reloadChats = useCallback(async () => {
    setChatsLoading(true);
    setChatsError(null);
    try {
      const list = await fetchChats(config);
      setChats(list);
    } catch (err) {
      setChatsError(
        err instanceof Error ? err.message : "Failed to load chats",
      );
    } finally {
      setChatsLoading(false);
    }
  }, [config]);

  useEffect(() => {
    void reloadChats();
  }, [reloadChats]);

  const abortStream = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const startNewChat = useCallback((asTemporary = false) => {
    abortRef.current?.abort();
    setActiveChatId(null);
    setActiveTitle("New chat");
    setMessages([]);
    setStreamError(null);
    setStreamingContent("");
    setStreamingThinking("");
    setTemporary(asTemporary);
  }, []);

  const openChat = useCallback(
    async (chatId: string) => {
      abortRef.current?.abort();
      setOpeningChatId(chatId);
      setStreamError(null);
      try {
        const detail: ChatDetail = await fetchChatDetail(config, chatId);
        setActiveChatId(detail.id);
        setActiveTitle(detail.title);
        setModelId(detail.modelId);
        setReasoningEffort(detail.reasoningEffort ?? "");
        setTemporary(false);
        setMessages(detail.messages);
        setStreamingContent("");
        setStreamingThinking("");
      } catch (err) {
        setStreamError(
          err instanceof Error ? err.message : "Failed to open chat",
        );
      } finally {
        setOpeningChatId(null);
      }
    },
    [config],
  );

  const removeChat = useCallback(
    async (chatId: string) => {
      try {
        await deleteChat(config, chatId);
        setChats((prev) => prev.filter((c) => c.id !== chatId));
        if (activeChatId === chatId) {
          startNewChat(false);
        }
      } catch (err) {
        setChatsError(
          err instanceof Error ? err.message : "Failed to delete chat",
        );
      }
    },
    [activeChatId, config, startNewChat],
  );

  const sendMessage = useCallback(
    async (rawMessage: string) => {
      const trimmed = rawMessage.trim();
      if (!trimmed || !modelId || isStreaming) return;

      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);
      setStreamError(null);
      setStreamingContent("");
      setStreamingThinking("");
      setStreamingModelId(modelId);
      setStreamingEffort(reasoningEffort || undefined);

      const optimisticUserId = `temp-user-${Date.now()}`;
      const optimisticUserMessage: LocalChatMessage = {
        id: optimisticUserId,
        chatId: activeChatId ?? "temp",
        role: "user",
        content: trimmed,
        createdAt: Date.now(),
      };

      const historyForTemp = temporary
        ? messages
            .filter(
              (m): m is LocalChatMessage & { role: "user" | "assistant" } =>
                m.role === "user" || m.role === "assistant",
            )
            .map((m) => ({ role: m.role, content: m.content }))
        : undefined;

      setMessages((prev) => [...prev, optimisticUserMessage]);

      let accContent = "";
      let accThinking = "";
      let resolvedChatId = activeChatId ?? undefined;
      let assistantId = `temp-assistant-${Date.now()}`;
      let doneUsage: TokenUsage | undefined;
      let doneDurationMs: number | undefined;
      let doneTps: number | undefined;
      let receivedDone = false;

      try {
        await streamChat(
          config,
          {
            ...(resolvedChatId && !temporary ? { chatId: resolvedChatId } : {}),
            modelId,
            message: trimmed,
            ...(historyForTemp ? { history: historyForTemp } : {}),
            ...(reasoningEffort ? { reasoningEffort } : {}),
            temporary,
          },
          (event, data) => {
            if (event === "chat:start") {
              const payload = data as {
                chatId?: string;
                assistantMessageId: string;
              };
              assistantId = payload.assistantMessageId;
              if (payload.chatId && !resolvedChatId) {
                resolvedChatId = payload.chatId;
                setActiveChatId(payload.chatId);
                onChatCreatedRef.current?.(payload.chatId);
                void reloadChats();
              }
            } else if (event === "chat:think") {
              const payload = data as { delta: string };
              accThinking += payload.delta;
              setStreamingThinking(accThinking);
            } else if (event === "chat:delta") {
              const payload = data as { delta: string };
              accContent += payload.delta;
              setStreamingContent(accContent);
            } else if (event === "chat:title") {
              const payload = data as { chatId: string; title: string };
              setActiveTitle(payload.title);
              setChats((prev) =>
                prev.map((c) =>
                  c.id === payload.chatId ? { ...c, title: payload.title } : c,
                ),
              );
            } else if (event === "chat:done") {
              const payload = data as {
                chatId?: string;
                messageId: string;
                durationMs: number;
                usage?: TokenUsage;
                tokensPerSecond?: number;
              };
              receivedDone = true;
              assistantId = payload.messageId;
              doneDurationMs = payload.durationMs;
              doneUsage = payload.usage;
              doneTps = payload.tokensPerSecond;
            } else if (event === "chat:error") {
              const payload = data as { message: string };
              setStreamError(payload.message);
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (!controller.signal.aborted) {
          setStreamError(
            err instanceof Error ? err.message : "Chat stream failed",
          );
        }
      } finally {
        if (accContent || accThinking) {
          const finalMessage: LocalChatMessage = {
            id: assistantId,
            chatId: resolvedChatId ?? "temp",
            role: "assistant",
            content: accContent,
            ...(accThinking ? { thinking: accThinking } : {}),
            modelId,
            ...(reasoningEffort ? { reasoningEffort } : {}),
            ...(doneDurationMs !== undefined
              ? { durationMs: doneDurationMs }
              : {}),
            ...(doneUsage ? { usage: doneUsage } : {}),
            ...(doneTps !== undefined ? { tokensPerSecond: doneTps } : {}),
            createdAt: Date.now(),
          };
          setMessages((prev) => [...prev, finalMessage]);
        }
        setStreamingContent("");
        setStreamingThinking("");
        setStreamingModelId(null);
        setStreamingEffort(undefined);
        setIsStreaming(false);
        abortRef.current = null;
        if (!temporary && (receivedDone || resolvedChatId)) {
          void reloadChats();
        }
      }
    },
    [
      activeChatId,
      config,
      isStreaming,
      messages,
      modelId,
      reasoningEffort,
      reloadChats,
      temporary,
    ],
  );

  return {
    chats,
    chatsLoading,
    chatsError,
    activeChatId,
    activeTitle,
    openingChatId,
    messages,
    modelId,
    setModelId,
    reasoningEffort,
    setReasoningEffort,
    temporary,
    setTemporary,
    isStreaming,
    streamError,
    streamingContent,
    streamingThinking,
    streamingModelId,
    streamingEffort,
    reloadChats,
    openChat,
    startNewChat,
    removeChat,
    sendMessage,
    abortStream,
  };
}
