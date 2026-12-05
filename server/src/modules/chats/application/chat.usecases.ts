import { randomUUID } from "node:crypto";
import type {
  ChatDetail,
  ChatStreamRequest,
  ChatSummary,
} from "@orchestrator/shared";
import { normalizeSessionTitle } from "../../orchestrator/domain/session-title";
import { ChatDomainError } from "../domain/chat.errors";
import type { ChatRepository } from "../domain/chat.repository";
import type {
  ChatEventEmitter,
  ChatModelStreamerPort,
  ChatTitleGeneratorPort,
} from "./chat.ports";

export interface ChatUseCasesDeps {
  chats: ChatRepository;
  streamer: ChatModelStreamerPort;
  titleGenerator?: ChatTitleGeneratorPort;
}

function buildFallbackTitle(message: string): string {
  const cleaned = message.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 60) return cleaned || "New chat";
  return `${cleaned.slice(0, 57)}...`;
}

export class ChatUseCases {
  private readonly chats: ChatRepository;
  private readonly streamer: ChatModelStreamerPort;
  private readonly titleGenerator?: ChatTitleGeneratorPort;

  constructor(deps: ChatUseCasesDeps) {
    this.chats = deps.chats;
    this.streamer = deps.streamer;
    this.titleGenerator = deps.titleGenerator;
  }

  listChats(limit = 50, offset = 0): ChatSummary[] {
    return this.chats.listChats(limit, offset);
  }

  getChat(id: string): ChatDetail {
    const chat = this.chats.getChat(id);
    if (!chat) {
      throw new ChatDomainError("CHAT_NOT_FOUND", `Chat not found: ${id}`);
    }
    return chat;
  }

  deleteChat(id: string): void {
    const deleted = this.chats.deleteChat(id);
    if (!deleted) {
      throw new ChatDomainError("CHAT_NOT_FOUND", `Chat not found: ${id}`);
    }
  }

  async streamMessage(
    request: ChatStreamRequest,
    emit: ChatEventEmitter,
    signal?: AbortSignal,
  ): Promise<void> {
    const temporary = Boolean(request.temporary);
    const trimmedMessage = request.message.trim();
    const userMessageId = randomUUID();
    const assistantMessageId = randomUUID();

    let chatId: string | undefined;
    let isFirstTurn = false;
    let priorMessages: Array<{ role: "user" | "assistant"; content: string }> =
      [];
    let effectiveSystemPrompt = request.systemPrompt?.trim() || undefined;

    if (!temporary) {
      if (request.chatId) {
        const existing = this.chats.getChat(request.chatId);
        if (!existing) {
          throw new ChatDomainError(
            "CHAT_NOT_FOUND",
            `Chat not found: ${request.chatId}`,
          );
        }
        chatId = existing.id;
        priorMessages = existing.messages
          .filter(
            (m): m is typeof m & { role: "user" | "assistant" } =>
              m.role === "user" || m.role === "assistant",
          )
          .map((m) => ({ role: m.role, content: m.content }));
        effectiveSystemPrompt =
          effectiveSystemPrompt ?? existing.systemPrompt ?? undefined;
        this.chats.updateChatSettings(existing.id, {
          modelId: request.modelId,
          reasoningEffort: request.reasoningEffort,
          systemPrompt: effectiveSystemPrompt,
        });
      } else {
        chatId = randomUUID();
        isFirstTurn = true;
        this.chats.createChat({
          id: chatId,
          title: buildFallbackTitle(trimmedMessage),
          modelId: request.modelId,
          reasoningEffort: request.reasoningEffort,
          systemPrompt: effectiveSystemPrompt,
        });
      }

      this.chats.appendMessage({
        id: userMessageId,
        chatId,
        role: "user",
        content: trimmedMessage,
      });
    } else if (request.history && request.history.length > 0) {
      priorMessages = request.history.map((turn) => ({
        role: turn.role,
        content: turn.content,
      }));
    }

    await emit("chat:start", {
      ...(chatId ? { chatId } : {}),
      temporary,
      modelId: request.modelId,
      ...(request.reasoningEffort
        ? { reasoningEffort: request.reasoningEffort }
        : {}),
      userMessageId,
      assistantMessageId,
    });

    const titlePromise =
      !temporary && isFirstTurn && chatId && this.titleGenerator
        ? this.titleGenerator
            .generateTitle(trimmedMessage, signal)
            .then((raw) => (raw ? normalizeSessionTitle(raw) : null))
            .catch(() => null)
        : null;

    const llmMessages: Array<{
      role: "system" | "user" | "assistant";
      content: string;
    }> = [];
    if (effectiveSystemPrompt) {
      llmMessages.push({ role: "system", content: effectiveSystemPrompt });
    }
    for (const turn of priorMessages) {
      llmMessages.push(turn);
    }
    llmMessages.push({ role: "user", content: trimmedMessage });

    let streamQueue: Promise<void> = Promise.resolve();
    const enqueue = (fn: () => Promise<void> | void) => {
      streamQueue = streamQueue.then(() => fn()).catch(() => {});
    };

    const result = await this.streamer.stream({
      modelId: request.modelId,
      messages: llmMessages,
      reasoningEffort: request.reasoningEffort,
      temperature: request.temperature,
      maxTokens: request.maxTokens,
      signal,
      onThink: (delta) => enqueue(() => emit("chat:think", { delta })),
      onDelta: (delta) => enqueue(() => emit("chat:delta", { delta })),
    });

    await streamQueue;

    if (!temporary && chatId && (result.content || result.thinking)) {
      this.chats.appendMessage({
        id: assistantMessageId,
        chatId,
        role: "assistant",
        content: result.content,
        thinking: result.thinking || undefined,
        modelId: request.modelId,
        reasoningEffort: request.reasoningEffort,
        durationMs: result.durationMs,
        usage: result.usage,
      });
    }

    if (titlePromise && chatId) {
      const generatedTitle = await titlePromise;
      if (generatedTitle) {
        this.chats.updateChatTitle(chatId, generatedTitle);
        await emit("chat:title", { chatId, title: generatedTitle });
      }
    }

    const outputTokens = result.usage?.outputTokens;
    const tokensPerSecond =
      typeof outputTokens === "number" &&
      outputTokens > 0 &&
      result.durationMs > 0
        ? Math.round((outputTokens / (result.durationMs / 1000)) * 10) / 10
        : undefined;

    await emit("chat:done", {
      ...(chatId ? { chatId } : {}),
      messageId: assistantMessageId,
      durationMs: result.durationMs,
      ...(result.usage ? { usage: result.usage } : {}),
      ...(tokensPerSecond !== undefined ? { tokensPerSecond } : {}),
    });
  }
}
