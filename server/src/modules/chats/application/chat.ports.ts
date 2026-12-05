import type {
  ChatEventMap,
  ChatEventName,
  ChatReasoningEffort,
  TokenUsage,
} from "@orchestrator/shared";

export type ChatEventEmitter = <K extends ChatEventName>(
  event: K,
  data: ChatEventMap[K],
) => Promise<void> | void;

export interface ChatStreamParams {
  modelId: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  reasoningEffort?: ChatReasoningEffort;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
  onThink: (delta: string) => void;
}

export interface ChatStreamResult {
  content: string;
  thinking: string;
  durationMs: number;
  usage?: TokenUsage;
}

export interface ChatModelStreamerPort {
  stream(params: ChatStreamParams): Promise<ChatStreamResult>;
}

export interface ChatTitleGeneratorPort {
  generateTitle(goal: string, signal?: AbortSignal): Promise<string | null>;
}
