import type {
  ChatDetail,
  ChatMessage,
  ChatReasoningEffort,
  ChatSummary,
  TokenUsage,
} from "@orchestrator/shared";

export interface CreateChatInput {
  id: string;
  title: string;
  modelId: string;
  reasoningEffort?: ChatReasoningEffort;
  systemPrompt?: string;
}

export interface AppendChatMessageInput {
  id: string;
  chatId: string;
  role: "user" | "assistant" | "system";
  content: string;
  thinking?: string;
  modelId?: string;
  reasoningEffort?: ChatReasoningEffort;
  durationMs?: number;
  usage?: TokenUsage;
}

export interface ChatRepository {
  listChats(limit?: number, offset?: number): ChatSummary[];
  getChat(id: string): ChatDetail | null;
  createChat(input: CreateChatInput): ChatSummary;
  updateChatSettings(
    id: string,
    settings: {
      modelId: string;
      reasoningEffort?: ChatReasoningEffort;
      systemPrompt?: string;
    },
  ): void;
  updateChatTitle(id: string, title: string): void;
  appendMessage(input: AppendChatMessageInput): ChatMessage;
  deleteChat(id: string): boolean;
}
