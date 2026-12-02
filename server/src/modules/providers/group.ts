import OpenAI from "openai";
import type { ProviderCapabilities, TokenUsage } from "@orchestrator/shared";
import type { UnifiedAgentProvider } from "./types";
import { OpenAICompatibleAdapter } from "./adapters/openai.adapter";
import {
  CliWorkerAdapter,
  type CliBuildArgsInput,
  type CliBuildStructuredArgsInput,
} from "./adapters/cli.adapter";

export interface ModelProfile {
  model: string;
  id?: string;
  capabilities?: Partial<ProviderCapabilities>;
}

export interface ProviderGroup {
  readonly id: string;
  readonly kind: "api" | "cli";
  readonly defaultCapabilities: ProviderCapabilities;
  healthCheck(): Promise<boolean>;
  discoverModels(): Promise<string[]>;
  createProvider(profile: ModelProfile): UnifiedAgentProvider;
}

export interface OpenAIGroupConfig {
  id: string;
  baseUrl: string;
  apiKey: string;
  defaultCapabilities: ProviderCapabilities;
}

export interface CliGroupConfig {
  id: string;
  binary: string;
  buildArgs: (input: CliBuildArgsInput) => string[];
  buildStructuredArgs?: (input: CliBuildStructuredArgsInput) => string[];
  promptViaStdin?: boolean;
  parseStructuredOutput?: (raw: string) => unknown;
  extractUsage?: (stdout: string, stderr: string) => TokenUsage | undefined;
  discoverModels?: () => Promise<string[]>;
  defaultCapabilities: ProviderCapabilities;
}

function buildProviderId(groupId: string, profile: ModelProfile): string {
  return profile.id ?? `${groupId}:${profile.model}`;
}

function mergeCapabilities(
  defaults: ProviderCapabilities,
  overrides?: Partial<ProviderCapabilities>,
): ProviderCapabilities {
  if (!overrides) return { ...defaults };
  const definedOverrides = Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined),
  ) as Partial<ProviderCapabilities>;
  return {
    ...defaults,
    ...definedOverrides,
  };
}

export function createOpenAIGroup(config: OpenAIGroupConfig): ProviderGroup {
  const client = new OpenAI({
    baseURL: config.baseUrl,
    apiKey: config.apiKey,
  });

  const healthCheck = async (): Promise<boolean> => {
    try {
      await client.models.list();
      return true;
    } catch {
      return false;
    }
  };

  const discoverModels = async (): Promise<string[]> => {
    try {
      const response = await client.models.list();
      return response.data.map((entry) => entry.id);
    } catch {
      return [];
    }
  };

  return {
    id: config.id,
    kind: "api",
    defaultCapabilities: config.defaultCapabilities,
    healthCheck,
    discoverModels,
    createProvider(profile: ModelProfile): UnifiedAgentProvider {
      return new OpenAICompatibleAdapter({
        id: buildProviderId(config.id, profile),
        group: config.id,
        model: profile.model,
        client,
        healthCheck,
        capabilities: mergeCapabilities(
          config.defaultCapabilities,
          profile.capabilities,
        ),
      });
    },
  };
}

export function createCliGroup(config: CliGroupConfig): ProviderGroup {
  const healthCheck = async (): Promise<boolean> => {
    return Bun.which(config.binary) !== null;
  };

  const discoverModels = async (): Promise<string[]> => {
    if (!config.discoverModels) return [];
    const raw = await config.discoverModels();
    return raw
      .map((line) => line.split("\t")[0]?.trim() ?? "")
      .filter(Boolean);
  };

  return {
    id: config.id,
    kind: "cli",
    defaultCapabilities: config.defaultCapabilities,
    healthCheck,
    discoverModels,
    createProvider(profile: ModelProfile): UnifiedAgentProvider {
      return new CliWorkerAdapter({
        id: buildProviderId(config.id, profile),
        group: config.id,
        model: profile.model,
        binary: config.binary,
        buildArgs: config.buildArgs,
        buildStructuredArgs: config.buildStructuredArgs,
        promptViaStdin: config.promptViaStdin,
        parseStructuredOutput: config.parseStructuredOutput,
        extractUsage: config.extractUsage,
        discoverModels: config.discoverModels,
        healthCheck,
        capabilities: mergeCapabilities(
          config.defaultCapabilities,
          profile.capabilities,
        ),
      });
    },
  };
}
