import { ExecutionPlanSchema } from "@orchestrator/shared";
import { MODEL_DEFAULTS } from "../../../config/models";
import type {
  PlannerPort,
  PlanRequest,
  PlanResult,
} from "../../orchestrator/application/orchestrator.ports";
import type { OrchestratorAgent } from "../../providers/domain/types";
import {
  resolvePlanTargetFiles,
  serializeWriteConflicts,
  validateExecutionDag,
} from "../domain/dag-validator";
import {
  normalizePlanSubtasks,
  rankPlannerIds,
} from "../domain/plan-normalizer";
import type {
  PlannerPromptLoader,
  PlannerProviderPort,
  ProjectFilesPort,
} from "./planner.ports";

export type { PlanRequest, PlanResult };

export interface TaskPlannerDeps {
  providers: PlannerProviderPort;
  projectFiles: ProjectFilesPort;
  loadPrompt: PlannerPromptLoader;
  defaultPlannerId?: string;
}

export class TaskPlanner implements PlannerPort {
  private readonly providers: PlannerProviderPort;
  private readonly projectFiles: ProjectFilesPort;
  private readonly loadPrompt: PlannerPromptLoader;
  private readonly defaultPlannerId: string;

  constructor(deps: TaskPlannerDeps) {
    this.providers = deps.providers;
    this.projectFiles = deps.projectFiles;
    this.loadPrompt = deps.loadPrompt;
    this.defaultPlannerId = deps.defaultPlannerId ?? MODEL_DEFAULTS.plannerId;
  }

  private async scanRepoTree(repoPath: string): Promise<string[]> {
    return this.projectFiles.listProjectFiles(repoPath, {
      maxFiles: 300,
      excludeLockfiles: true,
    });
  }

  async createPlan(req: PlanRequest): Promise<PlanResult> {
    if (req.signal?.aborted) {
      throw new Error("Planning aborted.");
    }

    const [repoFiles, allProviders] = await Promise.all([
      this.scanRepoTree(req.repoPath),
      this.providers.listAll(),
    ]);

    const rankedPlannerIds = rankPlannerIds(
      allProviders,
      req.complexity,
      req.orchestratorId,
      this.defaultPlannerId,
    );

    const candidateOrchestrators: OrchestratorAgent[] = [];
    const seenIds = new Set<string>();
    const addCandidate = (candidate: unknown): void => {
      if (
        candidate &&
        typeof candidate === "object" &&
        "id" in candidate &&
        typeof candidate.id === "string" &&
        !seenIds.has(candidate.id) &&
        "generateStructured" in candidate &&
        typeof candidate.generateStructured === "function"
      ) {
        seenIds.add(candidate.id);
        candidateOrchestrators.push(candidate as OrchestratorAgent);
      }
    };

    for (const id of rankedPlannerIds) {
      addCandidate(this.providers.get(id));
    }
    if (this.defaultPlannerId) {
      addCandidate(this.providers.get(this.defaultPlannerId));
    }
    for (const fallback of this.providers.getOrchestrators()) {
      addCandidate(fallback);
    }

    if (candidateOrchestrators.length === 0) {
      throw new Error("No OrchestratorAgent available in registry.");
    }

    const availableWorkers = allProviders.filter(
      (p) => p.available && p.capabilities.canWork,
    );

    if (availableWorkers.length === 0) {
      throw new Error(
        "No available WorkerAgents found (check API keys or CLI binaries).",
      );
    }

    const workerCatalog = availableWorkers
      .map(
        (w) =>
          `- "${w.id}" (group: ${w.group}, model: ${w.model}, kind: ${w.kind}, roles: [${w.capabilities.roles.join(", ") || "general"}], strength: ${w.capabilities.strengthTier}, nativeEdits: ${w.capabilities.editsFilesNatively}, vision: ${w.capabilities.supportsVision}, tier: ${w.capabilities.costTier})`,
      )
      .join("\n");

    const systemPrompt = await this.loadPrompt("planner");

    const conversationBlock = req.conversationContext?.trim()
      ? `${req.conversationContext}\n\n`
      : "";

    const userPrompt = `
${conversationBlock}      User Goal:
      ${req.userGoal}

      Available Workers:
      ${workerCatalog}

      Repository File Tree (${repoFiles.length} files):
      ${repoFiles.join("\n") || "(empty repository)"}
    `;

    let lastError: unknown;
    for (let i = 0; i < candidateOrchestrators.length; i += 1) {
      if (req.signal?.aborted) {
        throw new Error("Planning aborted.");
      }
      const orchestrator = candidateOrchestrators[i]!;
      req.onProgress?.({
        type: "info",
        text: `Planning with ${orchestrator.id}`,
        source: orchestrator.id,
      });
      try {
        const { data: rawPlan, usage } = await orchestrator.generateStructured({
          systemPrompt,
          userPrompt,
          schema: ExecutionPlanSchema,
          signal: req.signal,
          onProgress: req.onProgress,
        });

        validateExecutionDag(rawPlan);
        const plan = serializeWriteConflicts(
          normalizePlanSubtasks(
            resolvePlanTargetFiles(rawPlan, repoFiles),
            availableWorkers,
          ),
        );
        validateExecutionDag(plan);
        return {
          ...plan,
          group: orchestrator.group,
          model: orchestrator.model,
          usage,
        };
      } catch (err) {
        lastError = err;
        if (req.signal?.aborted) {
          throw err;
        }
        const nextCandidate = candidateOrchestrators[i + 1];
        if (nextCandidate) {
          const reason = err instanceof Error ? err.message : String(err);
          req.onProgress?.({
            type: "warn",
            text: `Planner ${orchestrator.id} failed (${reason}). Falling back to ${nextCandidate.id}.`,
            source: orchestrator.id,
          });
          continue;
        }
        throw err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Failed to generate execution plan.");
  }
}
