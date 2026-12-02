import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  ProviderCapabilitiesSchema,
  ProviderRoleSchema,
  StrengthTierSchema,
} from "@orchestrator/shared";

const ProviderCapabilitiesOverrideSchema = z.object({
  canPlan: z.boolean().optional(),
  canWork: z.boolean().optional(),
  editsFilesNatively: z.boolean().optional(),
  supportsVision: z.boolean().optional(),
  costTier: z.enum(["free", "subscription", "paid"]).optional(),
  maxConcurrency: z.number().int().min(1).optional(),
  roles: z.array(ProviderRoleSchema).optional(),
  strengthTier: StrengthTierSchema.optional(),
  priority: z.number().int().optional(),
});

export const CliFlagsSchema = z.object({
  common: z.array(z.string()).optional(),
  work: z.array(z.string()).optional(),
  readOnly: z.array(z.string()).optional(),
  write: z.array(z.string()).optional(),
  structured: z.array(z.string()).optional(),
});

export type CliFlagsConfig = z.infer<typeof CliFlagsSchema>;

export const ApiRequestParamsSchema = z.object({
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).optional(),
  reasoningEffort: z.enum(["low", "medium", "high"]).optional(),
});

export type ApiRequestParams = z.infer<typeof ApiRequestParamsSchema>;

const OpenAIProfilePresetSchema = z.object({
  capabilities: ProviderCapabilitiesOverrideSchema.optional(),
  apiParams: ApiRequestParamsSchema.optional(),
});

export type OpenAIProfilePreset = z.infer<typeof OpenAIProfilePresetSchema>;

const CliProfilePresetSchema = z.object({
  capabilities: ProviderCapabilitiesOverrideSchema.optional(),
  flags: CliFlagsSchema.optional(),
});

export type CliProfilePreset = z.infer<typeof CliProfilePresetSchema>;

const OpenAIModelProfileConfigSchema = z.object({
  model: z.string().min(1),
  id: z.string().min(1).optional(),
  profile: z.string().min(1).optional(),
  capabilities: ProviderCapabilitiesOverrideSchema.optional(),
  apiParams: ApiRequestParamsSchema.optional(),
});

const CliModelProfileConfigSchema = z.object({
  model: z.string().min(1),
  id: z.string().min(1).optional(),
  profile: z.string().min(1).optional(),
  capabilities: ProviderCapabilitiesOverrideSchema.optional(),
  flags: CliFlagsSchema.optional(),
});

function validateModelProfiles(
  models: Array<{ model: string; profile?: string }>,
  profiles: Record<string, unknown> | undefined,
  ctx: z.RefinementCtx,
): void {
  for (let i = 0; i < models.length; i++) {
    const profileName = models[i]?.profile;
    if (profileName && (!profiles || !(profileName in profiles))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["models", i, "profile"],
        message: `Unknown profile "${profileName}" for model "${models[i]?.model}"`,
      });
    }
  }
}

const OpenAIGroupFileSchema = z
  .object({
    baseUrl: z.string().min(1),
    defaultCapabilities: ProviderCapabilitiesSchema,
    defaultApiParams: ApiRequestParamsSchema.optional(),
    profiles: z.record(z.string(), OpenAIProfilePresetSchema).optional(),
    models: z.array(OpenAIModelProfileConfigSchema),
  })
  .superRefine((data, ctx) => {
    validateModelProfiles(data.models, data.profiles, ctx);
  });

const CliGroupFileSchema = z
  .object({
    defaultCapabilities: ProviderCapabilitiesSchema,
    defaultFlags: CliFlagsSchema.optional(),
    profiles: z.record(z.string(), CliProfilePresetSchema).optional(),
    models: z.array(CliModelProfileConfigSchema),
  })
  .superRefine((data, ctx) => {
    validateModelProfiles(data.models, data.profiles, ctx);
  });

export const ServerConfigSchema = z.object({
  defaults: z.object({
    routerId: z.string().min(1),
    plannerId: z.string().default(""),
    directAnswerId: z.string().min(1),
  }),
  providers: z.object({
    odu: OpenAIGroupFileSchema,
    codex: CliGroupFileSchema,
    agy: CliGroupFileSchema,
  }),
});

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

export function resolveCliFlags(
  ...layers: Array<CliFlagsConfig | undefined>
): CliFlagsConfig {
  const resolved: CliFlagsConfig = {};
  for (const layer of layers) {
    if (!layer) continue;
    if (layer.common !== undefined) resolved.common = [...layer.common];
    if (layer.work !== undefined) resolved.work = [...layer.work];
    if (layer.readOnly !== undefined) resolved.readOnly = [...layer.readOnly];
    if (layer.write !== undefined) resolved.write = [...layer.write];
    if (layer.structured !== undefined) {
      resolved.structured = [...layer.structured];
    }
  }
  return resolved;
}

export function resolveApiParams(
  ...layers: Array<ApiRequestParams | undefined>
): ApiRequestParams {
  const resolved: ApiRequestParams = {};
  for (const layer of layers) {
    if (!layer) continue;
    if (layer.temperature !== undefined) {
      resolved.temperature = layer.temperature;
    }
    if (layer.maxTokens !== undefined) {
      resolved.maxTokens = layer.maxTokens;
    }
    if (layer.reasoningEffort !== undefined) {
      resolved.reasoningEffort = layer.reasoningEffort;
    }
  }
  return resolved;
}

function loadServerConfig(): ServerConfig {
  const configPath =
    process.env.ORCHESTRATOR_CONFIG_PATH ??
    fileURLToPath(new URL("../../config.json", import.meta.url));
  const raw = JSON.parse(readFileSync(configPath, "utf-8")) as unknown;
  const parsed = ServerConfigSchema.parse(raw);

  return {
    defaults: {
      routerId: process.env.ROUTER_MODEL_ID ?? parsed.defaults.routerId,
      plannerId: process.env.PLANNER_MODEL_ID ?? parsed.defaults.plannerId,
      directAnswerId:
        process.env.DIRECT_ANSWER_MODEL_ID ?? parsed.defaults.directAnswerId,
    },
    providers: {
      ...parsed.providers,
      odu: {
        ...parsed.providers.odu,
        baseUrl: process.env.LLM_BASE_URL ?? parsed.providers.odu.baseUrl,
      },
    },
  };
}

export const appConfig = loadServerConfig();
export const MODEL_DEFAULTS = appConfig.defaults;
