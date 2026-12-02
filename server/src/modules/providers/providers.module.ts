import { buildControllerRouter } from "../../shared/http/controller.decorators";
import { ProvidersUseCases } from "./application/providers.usecases";
import type { ProviderRegistryPort } from "./domain/provider-registry.port";
import { ProvidersController } from "./infrastructure/http/providers.controller";
import { registry } from "./registry";

export function createProvidersModule(
  providerRegistry: ProviderRegistryPort = registry,
) {
  const useCases = new ProvidersUseCases(providerRegistry);
  const controller = new ProvidersController(useCases);
  const routes = buildControllerRouter(controller);

  return { controller, routes, useCases };
}
