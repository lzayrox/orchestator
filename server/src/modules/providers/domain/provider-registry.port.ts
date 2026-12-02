import type { ProviderCapabilities } from "@orchestrator/shared";
import type {
  OrchestratorAgent,
  UnifiedAgentProvider,
  WorkerAgent,
} from "./types";

export interface ProviderEntrySummary {
  id: string;
  group: string;
  model: string;
  kind: "api" | "cli";
  capabilities: ProviderCapabilities;
  available: boolean;
}

export interface ProviderGroupSummary {
  id: string;
  kind: "api" | "cli";
  available: boolean;
  registeredModels: string[];
  discoveredModels: string[];
}

export interface ProviderRegistryPort {
  get(id: string): UnifiedAgentProvider | undefined;
  getOrchestrators(): OrchestratorAgent[];
  getWorkers(): WorkerAgent[];
  listAll(): Promise<ProviderEntrySummary[]>;
  listGroups(): Promise<ProviderGroupSummary[]>;
  getGroupSummary(id: string): Promise<ProviderGroupSummary | null>;
}
