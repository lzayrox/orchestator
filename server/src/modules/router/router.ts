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

const REPO_REFERENCE_RE =
  /\b(this repo(sitory)?|this codebase|this project|in the repo(sitory)?|este repositorio|este repo|este proyecto|en el repo(sitorio)?|en el proyecto|en el c[oó]digo)\b/i;

function selectFallbackWorker(
  workers: ReadonlyArray<{
    id: string;
    capabilities: {
      roles: string[];
      costTier: string;
      editsFilesNatively: boolean;
      strengthTier: string;
    };
  }>,
  category: RouteDecision["category"],
  complexity: RouteDecision["complexity"],
): string {
  const isReadOnly = category === "question" || category === "docs";
  if (isReadOnly) {
    const freeAudit = workers.find(
      (w) =>
        w.capabilities.costTier === "free" &&
        w.capabilities.roles.includes("audit"),
    );
    if (freeAudit) return freeAudit.id;
    const anyAudit = workers.find((w) =>
      w.capabilities.roles.includes("audit"),
    );
    if (anyAudit) return anyAudit.id;
  } else {
    const preferStrong = complexity === "high";
    const nativeCode = workers.find(
      (w) =>
        w.capabilities.editsFilesNatively &&
        w.capabilities.roles.includes("code") &&
        (!preferStrong || w.capabilities.strengthTier === "strong"),
    );
    if (nativeCode) return nativeCode.id;
    const anyCode = workers.find((w) => w.capabilities.roles.includes("code"));
    if (anyCode) return anyCode.id;
  }
  return workers[0]!.id;
}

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

    let effectiveStrategy = decision.strategy;
    if (
      effectiveStrategy === "direct-answer" &&
      REPO_REFERENCE_RE.test(userGoal) &&
      workerIds.length > 0
    ) {
      effectiveStrategy =
        decision.complexity === "low" ? "single-worker" : "full-dag";
    }

    if (effectiveStrategy !== "direct-answer" && workerIds.length === 0) {
      throw new Error("No available WorkerAgents found to handle this task.");
    }

    const resolvedWorker =
      effectiveStrategy === "single-worker"
        ? workerIds.includes(decision.recommendedWorker)
          ? decision.recommendedWorker
          : selectFallbackWorker(workers, decision.category, decision.complexity)
        : "";

    const normalizedDecision =
      effectiveStrategy === "single-worker"
        ? {
            ...decision,
            strategy: effectiveStrategy,
            recommendedWorker: resolvedWorker,
          }
        : {
            ...decision,
            strategy: effectiveStrategy,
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
