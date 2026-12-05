import type { TokenUsage } from "./provider";

export type ChatReasoningEffort = "low" | "medium" | "high";
export type ChatRole = "user" | "assistant" | "system";

export interface ChatMessage {
  id: string;
  chatId: string;
  role: ChatRole;
  content: string;
  thinking?: string;
  modelId?: string;
  reasoningEffort?: ChatReasoningEffort;
  durationMs?: number;
  usage?: TokenUsage;
  createdAt: number;
}

export interface ChatSummary {
  id: string;
  title: string;
  modelId: string;
  reasoningEffort?: ChatReasoningEffort;
  systemPrompt?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatDetail extends ChatSummary {
  messages: ChatMessage[];
}

export interface ChatHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatStreamRequest {
  chatId?: string;
  modelId: string;
  message: string;
  history?: ChatHistoryTurn[];
  reasoningEffort?: ChatReasoningEffort;
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  temporary?: boolean;
}

export interface ChatEventMap {
  "chat:start": {
    chatId?: string;
    temporary: boolean;
    modelId: string;
    reasoningEffort?: ChatReasoningEffort;
    userMessageId: string;
    assistantMessageId: string;
  };
  "chat:think": {
    delta: string;
  };
  "chat:delta": {
    delta: string;
  };
  "chat:title": {
    chatId: string;
    title: string;
  };
  "chat:done": {
    chatId?: string;
    messageId: string;
    durationMs: number;
    usage?: TokenUsage;
    tokensPerSecond?: number;
  };
  "chat:error": {
    message: string;
  };
}

export type ChatEventName = keyof ChatEventMap;
