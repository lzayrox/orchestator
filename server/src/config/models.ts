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
});

const ModelProfileConfigSchema = z.object({
  model: z.string().min(1),
  id: z.string().min(1).optional(),
  capabilities: ProviderCapabilitiesOverrideSchema.optional(),
});

const OpenAIGroupFileSchema = z.object({
  baseUrl: z.string().min(1),
  defaultCapabilities: ProviderCapabilitiesSchema,
  models: z.array(ModelProfileConfigSchema),
});

const CliGroupFileSchema = z.object({
  defaultCapabilities: ProviderCapabilitiesSchema,
  models: z.array(ModelProfileConfigSchema),
});

const ServerConfigSchema = z.object({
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
