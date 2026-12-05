import { OpenAICompatibleAdapter } from "../../providers/adapters/openai.adapter";
import { registry } from "../../providers/registry";
import type {
  ChatModelStreamerPort,
  ChatStreamParams,
  ChatStreamResult,
} from "../application/chat.ports";
import { ChatDomainError } from "../domain/chat.errors";

export class RegistryChatStreamer implements ChatModelStreamerPort {
  async stream(params: ChatStreamParams): Promise<ChatStreamResult> {
    const provider = registry.get(params.modelId);
    if (!provider) {
      throw new ChatDomainError(
        "MODEL_NOT_FOUND",
        `Provider model not found: ${params.modelId}`,
      );
    }
    if (!(provider instanceof OpenAICompatibleAdapter)) {
      throw new ChatDomainError(
        "MODEL_NOT_STREAMABLE",
        `Direct chat streaming is only supported for API models (${params.modelId} is ${provider.kind}).`,
      );
    }

    return provider.streamChat({
      messages: params.messages,
      reasoningEffort: params.reasoningEffort,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      signal: params.signal,
      onDelta: params.onDelta,
      onThink: params.onThink,
    });
  }
}
