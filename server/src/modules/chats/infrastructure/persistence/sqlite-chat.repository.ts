import type { Database } from "bun:sqlite";
import type {
  ChatDetail,
  ChatMessage,
  ChatReasoningEffort,
  ChatRole,
  ChatSummary,
  TokenUsage,
} from "@orchestrator/shared";
import defaultDb from "../../../../db/init";
import type {
  AppendChatMessageInput,
  ChatRepository,
  CreateChatInput,
} from "../../domain/chat.repository";

interface ChatRow {
  id: string;
  title: string;
  model_id: string;
  reasoning_effort: string | null;
  system_prompt: string | null;
  created_at: number;
  updated_at: number;
}

interface ChatMessageRow {
  id: string;
  chat_id: string;
  role: string;
  content: string;
  thinking: string | null;
  model_id: string | null;
  reasoning_effort: string | null;
  duration_ms: number | null;
  usage_json: string | null;
  created_at: number;
}

function parseReasoningEffort(
  value: string | null,
): ChatReasoningEffort | undefined {
  if (value === "low" || value === "medium" || value === "high") return value;
  return undefined;
}

function parseUsage(raw: string | null): TokenUsage | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as TokenUsage;
  } catch {
    return undefined;
  }
}

function mapChatRow(row: ChatRow): ChatSummary {
  const effort = parseReasoningEffort(row.reasoning_effort);
  return {
    id: row.id,
    title: row.title,
    modelId: row.model_id,
    ...(effort ? { reasoningEffort: effort } : {}),
    ...(row.system_prompt ? { systemPrompt: row.system_prompt } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessageRow(row: ChatMessageRow): ChatMessage {
  const effort = parseReasoningEffort(row.reasoning_effort);
  const usage = parseUsage(row.usage_json);
  return {
    id: row.id,
    chatId: row.chat_id,
    role: row.role as ChatRole,
    content: row.content,
    ...(row.thinking ? { thinking: row.thinking } : {}),
    ...(row.model_id ? { modelId: row.model_id } : {}),
    ...(effort ? { reasoningEffort: effort } : {}),
    ...(row.duration_ms !== null ? { durationMs: row.duration_ms } : {}),
    ...(usage ? { usage } : {}),
    createdAt: row.created_at,
  };
}

export class SqliteChatRepository implements ChatRepository {
  constructor(private readonly db: Database = defaultDb) {}

  listChats(limit = 50, offset = 0): ChatSummary[] {
    const rows = this.db
      .query<ChatRow, [number, number]>(
        "SELECT id, title, model_id, reasoning_effort, system_prompt, created_at, updated_at FROM chats ORDER BY updated_at DESC LIMIT ? OFFSET ?;",
      )
      .all(limit, offset);
    return rows.map(mapChatRow);
  }

  getChat(id: string): ChatDetail | null {
    const row = this.db
      .query<ChatRow, [string]>(
        "SELECT id, title, model_id, reasoning_effort, system_prompt, created_at, updated_at FROM chats WHERE id = ?;",
      )
      .get(id);
    if (!row) return null;

    const messageRows = this.db
      .query<ChatMessageRow, [string]>(
        "SELECT id, chat_id, role, content, thinking, model_id, reasoning_effort, duration_ms, usage_json, created_at FROM chat_messages WHERE chat_id = ? ORDER BY created_at ASC, rowid ASC;",
      )
      .all(id);

    return {
      ...mapChatRow(row),
      messages: messageRows.map(mapMessageRow),
    };
  }

  createChat(input: CreateChatInput): ChatSummary {
    const now = Date.now();
    this.db
      .query(
        "INSERT INTO chats (id, title, model_id, reasoning_effort, system_prompt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?);",
      )
      .run(
        input.id,
        input.title,
        input.modelId,
        input.reasoningEffort ?? null,
        input.systemPrompt ?? null,
        now,
        now,
      );
    return {
      id: input.id,
      title: input.title,
      modelId: input.modelId,
      ...(input.reasoningEffort
        ? { reasoningEffort: input.reasoningEffort }
        : {}),
      ...(input.systemPrompt ? { systemPrompt: input.systemPrompt } : {}),
      createdAt: now,
      updatedAt: now,
    };
  }

  updateChatSettings(
    id: string,
    settings: {
      modelId: string;
      reasoningEffort?: ChatReasoningEffort;
      systemPrompt?: string;
    },
  ): void {
    this.db
      .query(
        "UPDATE chats SET model_id = ?, reasoning_effort = ?, system_prompt = ?, updated_at = ? WHERE id = ?;",
      )
      .run(
        settings.modelId,
        settings.reasoningEffort ?? null,
        settings.systemPrompt ?? null,
        Date.now(),
        id,
      );
  }

  updateChatTitle(id: string, title: string): void {
    this.db
      .query("UPDATE chats SET title = ?, updated_at = ? WHERE id = ?;")
      .run(title, Date.now(), id);
  }

  appendMessage(input: AppendChatMessageInput): ChatMessage {
    const now = Date.now();
    this.db
      .query(
        "INSERT INTO chat_messages (id, chat_id, role, content, thinking, model_id, reasoning_effort, duration_ms, usage_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);",
      )
      .run(
        input.id,
        input.chatId,
        input.role,
        input.content,
        input.thinking ?? null,
        input.modelId ?? null,
        input.reasoningEffort ?? null,
        input.durationMs ?? null,
        input.usage ? JSON.stringify(input.usage) : null,
        now,
      );
    this.db
      .query("UPDATE chats SET updated_at = ? WHERE id = ?;")
      .run(now, input.chatId);

    return {
      id: input.id,
      chatId: input.chatId,
      role: input.role,
      content: input.content,
      ...(input.thinking ? { thinking: input.thinking } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.reasoningEffort
        ? { reasoningEffort: input.reasoningEffort }
        : {}),
      ...(input.durationMs !== undefined
        ? { durationMs: input.durationMs }
        : {}),
      ...(input.usage ? { usage: input.usage } : {}),
      createdAt: now,
    };
  }

  deleteChat(id: string): boolean {
    const result = this.db.query("DELETE FROM chats WHERE id = ?;").run(id);
    return result.changes > 0;
  }
}

export const chatsRepo = new SqliteChatRepository();
