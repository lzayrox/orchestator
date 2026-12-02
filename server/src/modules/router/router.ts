import { z } from "zod";
import type { ProgressCallback } from "@orchestrator/shared";
import { registry } from "../providers/registry";
import { loadPrompt } from "../../prompts/loader";
import { MODEL_DEFAULTS } from "../../config/models";
import { prependConversationContext } from "../orchestrator/conversation-context";
import type {
  RouteDecision,
  RouteResult,
} from "../orchestrator/orchestrator.ports";

export type { RouteDecision, RouteResult };

export const RouteDecisionSchema = z.object({
  strategy: z.enum(["direct-answer", "single-worker", "full-dag"]),
  category: z.enum(["question", "bugfix", "feature", "refactor", "docs"]),
  complexity: z.enum(["low", "medium", "high"]).default("medium"),
  recommendedWorker: z.string(),
  targetFiles: z.array(z.string()).default([]),
  reasoning: z.string(),
});

export class TaskRouter {
  async classify(
    userGoal: string,
    routerId: string = MODEL_DEFAULTS.routerId,
    signal?: AbortSignal,
    onProgress?: ProgressCallback,
    conversationContext?: string,
  ): Promise<RouteResult> {
    if (signal?.aborted) {
      throw new Error("Routing aborted.");
    }

    const router =
      registry.get(routerId) ??
      registry.get(MODEL_DEFAULTS.routerId) ??
      registry.getOrchestrators()[0];

    if (
      !router ||
      !("generateStructured" in router) ||
      typeof router.generateStructured !== "function"
    ) {
      throw new Error("No router model available in registry.");
    }

    const workers = (await registry.listAll()).filter(
      (p) => p.available && p.capabilities.canWork,
    );
    const workerIds = workers.map((w) => w.id);
    const availableWorkers = JSON.stringify(
      workers.map((w) => ({
        id: w.id,
        group: w.group,
        model: w.model,
        kind: w.kind,
        roles: w.capabilities.roles,
        strengthTier: w.capabilities.strengthTier,
        editsFilesNatively: w.capabilities.editsFilesNatively,
        supportsVision: w.capabilities.supportsVision,
        costTier: w.capabilities.costTier,
      })),
    );

    const systemPrompt = await loadPrompt("router", { availableWorkers });

    const { data: decision, usage } = await router.generateStructured({
      systemPrompt,
      userPrompt: prependConversationContext(userGoal, conversationContext),
      schema: RouteDecisionSchema,
      signal,
      onProgress,
    });

    if (decision.strategy !== "direct-answer" && workerIds.length === 0) {
      throw new Error("No available WorkerAgents found to handle this task.");
    }

    if (
      decision.strategy === "single-worker" &&
      !workerIds.includes(decision.recommendedWorker)
    ) {
      throw new Error(
        `Router selected unavailable worker: "${decision.recommendedWorker}".`,
      );
    }

    const normalizedDecision =
      decision.strategy === "single-worker"
        ? decision
        : {
            ...decision,
            recommendedWorker: "",
            targetFiles: [],
          };

    return {
      ...normalizedDecision,
      group: router.group,
      model: router.model,
      usage,
    };
  }
}
