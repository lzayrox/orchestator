import { validateRepoPath } from "../../config/security";
import type { SessionRepository } from "../sessions/session.port";
import { createOrchestrateTaskUseCase } from "./orchestrate.factory";
import { createOrchestrateController } from "./infrastructure/http/orchestrate.controller";

export interface OrchestratorModuleDeps {
  sessions?: SessionRepository;
}

export function createOrchestratorModule(deps: OrchestratorModuleDeps = {}) {
  const useCase = createOrchestrateTaskUseCase({
    sessions: deps.sessions,
  });
  const routes = createOrchestrateController({
    useCase,
    validateRepoPath,
  });

  return { routes, useCase };
}
