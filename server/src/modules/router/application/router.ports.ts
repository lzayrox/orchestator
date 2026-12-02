import type { ProviderRegistryPort } from "../../providers/domain/provider-registry.port";

export type RouterProviderPort = Pick<
  ProviderRegistryPort,
  "get" | "getOrchestrators" | "listAll"
>;

export type RouterPromptLoader = (
  name: string,
  variables?: Record<string, string>,
) => Promise<string>;
