import OpenAI from "openai";
import type { ProviderCapabilities, TokenUsage } from "@orchestrator/shared";
import {
  resolveApiParams,
  resolveCliFlags,
  type ApiRequestParams,
  type CliFlagsConfig,
  type CliProfilePreset,
  type OpenAIProfilePreset,
} from "../../config/models";
import type { UnifiedAgentProvider } from "./domain/types";
import { OpenAICompatibleAdapter } from "./adapters/openai.adapter";
import {
  CliWorkerAdapter,
  type CliBuildArgsInput,
  type CliBuildStructuredArgsInput,
} from "./adapters/cli.adapter";

export interface ModelProfile {
  model: string;
  id?: string;
  profile?: string;
  capabilities?: Partial<ProviderCapabilities>;
  flags?: CliFlagsConfig;
  apiParams?: ApiRequestParams;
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
  defaultApiParams?: ApiRequestParams;
  profiles?: Record<string, OpenAIProfilePreset>;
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
  defaultFlags?: CliFlagsConfig;
  profiles?: Record<string, CliProfilePreset>;
}

function buildProviderId(groupId: string, profile: ModelProfile): string {
  return profile.id ?? `${groupId}:${profile.model}`;
}

export function mergeCapabilities(
  defaults: ProviderCapabilities,
  ...layers: Array<Partial<ProviderCapabilities> | undefined>
): ProviderCapabilities {
  let merged: ProviderCapabilities = { ...defaults };
  for (const overrides of layers) {
    if (!overrides) continue;
    const definedOverrides = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined),
    ) as Partial<ProviderCapabilities>;
    merged = {
      ...merged,
      ...definedOverrides,
    };
  }
  return merged;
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
      const preset = profile.profile
        ? config.profiles?.[profile.profile]
        : undefined;
      return new OpenAICompatibleAdapter({
        id: buildProviderId(config.id, profile),
        group: config.id,
        model: profile.model,
        client,
        healthCheck,
        capabilities: mergeCapabilities(
          config.defaultCapabilities,
          preset?.capabilities,
          profile.capabilities,
        ),
        apiParams: resolveApiParams(
          config.defaultApiParams,
          preset?.apiParams,
          profile.apiParams,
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
      const preset = profile.profile
        ? config.profiles?.[profile.profile]
        : undefined;
      return new CliWorkerAdapter({
        id: buildProviderId(config.id, profile),
        group: config.id,
        model: profile.model,
        binary: config.binary,
        buildArgs: config.buildArgs,
        buildStructuredArgs: config.buildStructuredArgs,
        flags: resolveCliFlags(
          config.defaultFlags,
          preset?.flags,
          profile.flags,
        ),
        promptViaStdin: config.promptViaStdin,
        parseStructuredOutput: config.parseStructuredOutput,
        extractUsage: config.extractUsage,
        discoverModels: config.discoverModels,
        healthCheck,
        capabilities: mergeCapabilities(
          config.defaultCapabilities,
          preset?.capabilities,
          profile.capabilities,
        ),
      });
    },
  };
}
