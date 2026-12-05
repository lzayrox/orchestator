import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import type { ChatEventMap, ChatEventName } from "@orchestrator/shared";
import { runMigrations } from "../../../db/migrations";
import { ChatDomainError } from "../domain/chat.errors";
import { SqliteChatRepository } from "../infrastructure/persistence/sqlite-chat.repository";
import type { ChatModelStreamerPort } from "./chat.ports";
import { ChatUseCases } from "./chat.usecases";

function createTestRepo(): SqliteChatRepository {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  return new SqliteChatRepository(db);
}

describe("ChatUseCases and SqliteChatRepository", () => {
  test("persists multi-turn chat, streams think/delta events, and generates title on turn 1", async () => {
    const repo = createTestRepo();
    const receivedMessages: Array<Array<{ role: string; content: string }>> = [];
    const streamer: ChatModelStreamerPort = {
      async stream(params) {
        receivedMessages.push(params.messages);
        params.onThink("considering...");
        params.onDelta("Hello ");
        params.onDelta("world");
        return {
          content: "Hello world",
          thinking: "considering...",
          durationMs: 500,
          usage: {
            inputTokens: 20,
            outputTokens: 10,
            thinkingTokens: 5,
            totalTokens: 30,
          },
        };
      },
    };

    const useCases = new ChatUseCases({
      chats: repo,
      streamer,
      titleGenerator: {
        async generateTitle() {
          return "Quick Greeting Chat";
        },
      },
    });

    const events: Array<{ event: ChatEventName; data: unknown }> = [];
    await useCases.streamMessage(
      {
        modelId: "odu:gpt-oss-120b",
        message: "Say hello",
        reasoningEffort: "low",
      },
      (event, data) => {
        events.push({ event, data });
      },
    );

    const startEvent = events.find((e) => e.event === "chat:start")?.data as
      | ChatEventMap["chat:start"]
      | undefined;
    expect(startEvent?.chatId).toBeDefined();
    expect(startEvent?.temporary).toBe(false);

    const titleEvent = events.find((e) => e.event === "chat:title")?.data as
      | ChatEventMap["chat:title"]
      | undefined;
    expect(titleEvent?.title).toBe("Quick Greeting Chat");

    const doneEvent = events.find((e) => e.event === "chat:done")?.data as
      | ChatEventMap["chat:done"]
      | undefined;
    expect(doneEvent?.tokensPerSecond).toBe(20);

    const chatId = startEvent!.chatId!;
    const detail = useCases.getChat(chatId);
    expect(detail.title).toBe("Quick Greeting Chat");
    expect(detail.messages).toHaveLength(2);
    expect(detail.messages[0]?.role).toBe("user");
    expect(detail.messages[1]?.content).toBe("Hello world");
    expect(detail.messages[1]?.thinking).toBe("considering...");

    await useCases.streamMessage(
      {
        chatId,
        modelId: "odu:gpt-oss-120b",
        message: "Follow up",
        reasoningEffort: "high",
      },
      () => {},
    );

    expect(receivedMessages[1]).toEqual([
      { role: "user", content: "Say hello" },
      { role: "assistant", content: "Hello world" },
      { role: "user", content: "Follow up" },
    ]);

    expect(useCases.listChats()).toHaveLength(1);
    useCases.deleteChat(chatId);
    expect(useCases.listChats()).toHaveLength(0);
    expect(() => useCases.getChat(chatId)).toThrow(ChatDomainError);
  });

  test("streams temporary chat using client history without writing to SQLite", async () => {
    const repo = createTestRepo();
    let capturedMessages: Array<{ role: string; content: string }> = [];
    const streamer: ChatModelStreamerPort = {
      async stream(params) {
        capturedMessages = params.messages;
        params.onDelta("Temporary reply");
        return {
          content: "Temporary reply",
          thinking: "",
          durationMs: 200,
        };
      },
    };

    const useCases = new ChatUseCases({ chats: repo, streamer });
    const events: ChatEventName[] = [];

    await useCases.streamMessage(
      {
        modelId: "odu:gpt-oss-20b",
        message: "Second question",
        history: [
          { role: "user", content: "First question" },
          { role: "assistant", content: "First answer" },
        ],
        systemPrompt: "Be brief",
        temporary: true,
      },
      (event) => {
        events.push(event);
      },
    );

    expect(events).toEqual(["chat:start", "chat:delta", "chat:done"]);
    expect(capturedMessages).toEqual([
      { role: "system", content: "Be brief" },
      { role: "user", content: "First question" },
      { role: "assistant", content: "First answer" },
      { role: "user", content: "Second question" },
    ]);
    expect(repo.listChats()).toHaveLength(0);
  });
});
