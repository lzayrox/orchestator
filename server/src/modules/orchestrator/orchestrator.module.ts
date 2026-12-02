import { validateRepoPath } from "../../config/security";
import { buildControllerRouter } from "../../shared/http/controller.decorators";
import type { SessionRepository } from "../sessions/domain/session.repository";
import { OrchestrateController } from "./infrastructure/http/orchestrate.controller";
import { createOrchestrateTaskUseCase } from "./infrastructure/orchestrate.factory";

export interface OrchestratorModuleDeps {
  sessions?: SessionRepository;
}

export function createOrchestratorModule(deps: OrchestratorModuleDeps = {}) {
  const useCase = createOrchestrateTaskUseCase({
    sessions: deps.sessions,
  });
  const controller = new OrchestrateController({
    useCase,
    validateRepoPath,
  });
  const routes = buildControllerRouter(controller);

  return { controller, routes, useCase };
}
