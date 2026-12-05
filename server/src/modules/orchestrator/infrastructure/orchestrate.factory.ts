import type { OrchestratorAgent } from "@orchestrator/shared";
import { MODEL_DEFAULTS } from "../../../config/models";
import { loadPrompt } from "../../../prompts/loader";
import { createPlannerModule } from "../../planner/planner.module";
import { registry } from "../../providers/registry";
import { createRouterModule } from "../../router/router.module";
import type { SessionRepository } from "../../sessions/domain/session.repository";
import { sessionsRepo } from "../../sessions/infrastructure/persistence/sqlite-session.repository";
import { createWorkerModule } from "../../worker/worker.module";
import { OrchestrateTaskUseCase } from "../application/orchestrate.usecase";
import { DirectAnswerStrategy } from "../application/strategies/direct-answer.strategy";
import { FullDagStrategy } from "../application/strategies/full-dag.strategy";
import { PlanExecutionService } from "../application/strategies/plan-execution.service";
import { SingleWorkerStrategy } from "../application/strategies/single-worker.strategy";
import { LlmSessionTitleGenerator } from "./session-title.adapter";

function resolveDirectAnswerModel(): OrchestratorAgent | undefined {
  const candidate =
    registry.get(MODEL_DEFAULTS.directAnswerId) ??
    registry.getOrchestrators()[0];
  if (
    candidate &&
    "generateStructured" in candidate &&
    typeof candidate.generateStructured === "function"
  ) {
    return candidate as OrchestratorAgent;
  }
  return undefined;
}

export interface OrchestrateFactoryDeps {
  sessions?: SessionRepository;
}

export function createOrchestrateTaskUseCase(
  deps: OrchestrateFactoryDeps = {},
): OrchestrateTaskUseCase {
  const sessions = deps.sessions ?? sessionsRepo;
  const { router } = createRouterModule();
  const { planner } = createPlannerModule();
  const { runner, staging, verification } = createWorkerModule();
  const planExecutor = new PlanExecutionService({
    runner,
    sessions,
    staging,
    verification,
    router,
    planner,
  });

  return new OrchestrateTaskUseCase({
    router,
    sessions,
    titleGenerator: new LlmSessionTitleGenerator(),
    strategies: [
      new DirectAnswerStrategy({
        sessions,
        resolveModel: resolveDirectAnswerModel,
        loadSystemPrompt: () => loadPrompt("direct-answer"),
      }),
      new SingleWorkerStrategy(planExecutor),
      new FullDagStrategy({
        planner,
        planExecutor,
      }),
    ],
  });
}
