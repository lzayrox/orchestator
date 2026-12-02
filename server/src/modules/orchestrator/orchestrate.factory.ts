import type { OrchestratorAgent } from "@orchestrator/shared";
import { MODEL_DEFAULTS } from "../../config/models";
import type { SessionRepository } from "../sessions/session.port";
import { sessionsRepo } from "../sessions/sqlite-session.repository";
import { loadPrompt } from "../../prompts/loader";
import { TaskPlanner } from "../planner/planner";
import { registry } from "../providers/registry";
import { TaskRouter } from "../router/router";
import { DagRunner } from "../worker/runner";
import { sessionStagingAdapter } from "../worker/session-approval.service";
import { OrchestrateTaskUseCase } from "./orchestrate.usecase";
import { DirectAnswerStrategy } from "./strategies/direct-answer.strategy";
import { FullDagStrategy } from "./strategies/full-dag.strategy";
import { PlanExecutionService } from "./strategies/plan-execution.service";
import { SingleWorkerStrategy } from "./strategies/single-worker.strategy";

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
  const router = new TaskRouter();
  const planner = new TaskPlanner();
  const runner = new DagRunner();
  const planExecutor = new PlanExecutionService({
    runner,
    sessions,
    staging: sessionStagingAdapter,
    router,
    planner,
  });

  return new OrchestrateTaskUseCase({
    router,
    sessions,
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
