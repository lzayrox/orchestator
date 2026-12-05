import type { ProgressCallback } from "@orchestrator/shared";
import { MODEL_DEFAULTS } from "../../../config/models";
import { prependConversationContext } from "../../orchestrator/domain/conversation-context";
import type {
  RouteDecision,
  RouteResult,
  RouterPort,
} from "../../orchestrator/application/orchestrator.ports";
import {
  normalizeRouteDecision,
  RouteDecisionSchema,
} from "../domain/routing-policy";
import type { RouterPromptLoader, RouterProviderPort } from "./router.ports";

export type { RouteDecision, RouteResult };

export interface TaskRouterDeps {
  providers: RouterProviderPort;
  loadPrompt: RouterPromptLoader;
  defaultRouterId?: string;
}

export class TaskRouter implements RouterPort {
  private readonly providers: RouterProviderPort;
  private readonly loadPrompt: RouterPromptLoader;
  private readonly defaultRouterId: string;

  constructor(deps: TaskRouterDeps) {
    this.providers = deps.providers;
    this.loadPrompt = deps.loadPrompt;
    this.defaultRouterId = deps.defaultRouterId ?? MODEL_DEFAULTS.routerId;
  }

  async classify(
    userGoal: string,
    routerId: string = this.defaultRouterId,
    signal?: AbortSignal,
    onProgress?: ProgressCallback,
    conversationContext?: string,
  ): Promise<RouteResult> {
    if (signal?.aborted) {
      throw new Error("Routing aborted.");
    }

    const router =
      this.providers.get(routerId) ??
      this.providers.get(this.defaultRouterId) ??
      this.providers.getOrchestrators()[0];

    if (
      !router ||
      !("generateStructured" in router) ||
      typeof router.generateStructured !== "function"
    ) {
      throw new Error("No router model available in registry.");
    }

    const workers = (await this.providers.listAll()).filter(
      (p) => p.available && p.capabilities.canWork,
    );
    const availableWorkers = workers
      .map(
        (w) =>
          `${w.id} | ${w.kind} | ${w.capabilities.costTier} | ${w.capabilities.strengthTier} | nativeEdits=${w.capabilities.editsFilesNatively} | vision=${w.capabilities.supportsVision} | ${w.capabilities.roles.join(",") || "general"}`,
      )
      .join("\n");

    const systemPrompt = await this.loadPrompt("router", { availableWorkers });

    onProgress?.({
      type: "info",
      text: `Routing with ${router.id}`,
      source: router.id,
    });

    const { data: decision, usage } = await router.generateStructured({
      systemPrompt,
      userPrompt: prependConversationContext(userGoal, conversationContext),
      schema: RouteDecisionSchema,
      signal,
      onProgress,
    });

    const normalizedDecision = normalizeRouteDecision(
      decision,
      userGoal,
      workers,
    );

    return {
      ...normalizedDecision,
      group: router.group,
      model: router.model,
      usage,
    };
  }
}
