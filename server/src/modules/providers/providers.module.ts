import { createProvidersController } from "./infrastructure/http/providers.controller";
import { registry, type ProviderRegistry } from "./registry";

export function createProvidersModule(
  providerRegistry: ProviderRegistry = registry,
) {
  const routes = createProvidersController(providerRegistry);
  return { routes };
}
