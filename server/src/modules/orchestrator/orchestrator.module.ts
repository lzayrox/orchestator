import { validateRepoPath } from "../../config/security";
import { createOrchestrateTaskUseCase } from "./orchestrate.factory";
import { createOrchestrateController } from "./infrastructure/http/orchestrate.controller";

export function createOrchestratorModule() {
  const useCase = createOrchestrateTaskUseCase();
  const routes = createOrchestrateController({
    useCase,
    validateRepoPath,
  });

  return { routes, useCase };
}
