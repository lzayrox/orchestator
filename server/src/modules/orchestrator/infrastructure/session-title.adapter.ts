import { z } from "zod";
import type { OrchestratorAgent } from "@orchestrator/shared";
import { MODEL_DEFAULTS } from "../../../config/models";
import { loadPrompt } from "../../../prompts/loader";
import type { ProviderRegistryPort } from "../../providers/domain/provider-registry.port";
import { registry as defaultRegistry } from "../../providers/registry";
import type { SessionTitleGeneratorPort } from "../application/orchestrator.ports";
import { normalizeSessionTitle } from "../domain/session-title";

const SessionTitleSchema = z.object({
  title: z.string().min(1).max(120),
});

export interface SessionTitleAdapterDeps {
  providers?: Pick<ProviderRegistryPort, "get" | "getOrchestrators">;
  loadSystemPrompt?: () => Promise<string>;
  defaultModelId?: string;
}

export class LlmSessionTitleGenerator implements SessionTitleGeneratorPort {
  private readonly providers: Pick<
    ProviderRegistryPort,
    "get" | "getOrchestrators"
  >;
  private readonly loadSystemPrompt: () => Promise<string>;
  private readonly defaultModelId: string;

  constructor(deps: SessionTitleAdapterDeps = {}) {
    this.providers = deps.providers ?? defaultRegistry;
    this.loadSystemPrompt =
      deps.loadSystemPrompt ?? (() => loadPrompt("session-title"));
    this.defaultModelId = deps.defaultModelId ?? MODEL_DEFAULTS.routerId;
  }

  private resolveModel(): OrchestratorAgent | undefined {
    const preferred = this.providers.get(this.defaultModelId);
    if (
      preferred &&
      "generateStructured" in preferred &&
      typeof preferred.generateStructured === "function"
    ) {
      return preferred as OrchestratorAgent;
    }

    const orchestrators = this.providers.getOrchestrators();
    return (
      orchestrators.find((agent) => agent.capabilities.costTier === "free") ??
      orchestrators[0]
    );
  }

  async generateTitle(
    userGoal: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    if (signal?.aborted) {
      return null;
    }

    const model = this.resolveModel();
    if (!model) {
      return null;
    }

    const systemPrompt = await this.loadSystemPrompt();
    const { data } = await model.generateStructured({
      systemPrompt,
      userPrompt: userGoal.slice(0, 1_500),
      schema: SessionTitleSchema,
      signal,
    });

    return normalizeSessionTitle(data.title);
  }
}
