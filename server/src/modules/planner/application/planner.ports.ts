import type { ProviderRegistryPort } from "../../providers/domain/provider-registry.port";

export type PlannerProviderPort = Pick<
  ProviderRegistryPort,
  "get" | "getOrchestrators" | "listAll"
>;

export interface ProjectFilesPort {
  listProjectFiles(
    repoPath: string,
    options?: {
      maxFiles?: number;
      excludeLockfiles?: boolean;
    },
  ): Promise<string[]>;
}

export type PlannerPromptLoader = (
  name: string,
  variables?: Record<string, string>,
) => Promise<string>;
