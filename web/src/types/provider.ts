import type { ProviderCapabilities } from "@orchestrator/shared";

export interface ProviderOption {
  id: string;
  group: string;
  model: string;
  kind: "api" | "cli";
  capabilities: ProviderCapabilities;
  available: boolean;
}
