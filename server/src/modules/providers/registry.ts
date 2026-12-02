import type { ProviderCapabilities } from "@orchestrator/shared";
import { appConfig } from "../../config/models";
import type {
  OrchestratorAgent,
  UnifiedAgentProvider,
  WorkerAgent,
} from "./types";
import {
  createCliGroup,
  createOpenAIGroup,
  type ModelProfile,
  type ProviderGroup,
} from "./group";
import { discoverCodexModels } from "./discovery/codex-discovery";
import { parseAgyUsage, parseCodexUsage } from "../../utils/token-usage";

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

export class ProviderRegistry {
  private readonly groups = new Map<string, ProviderGroup>();
  private readonly providers = new Map<string, UnifiedAgentProvider>();

  register(provider: UnifiedAgentProvider): this {
    this.providers.set(provider.id, provider);
    return this;
  }

  registerGroup(group: ProviderGroup, profiles: ModelProfile[]): this {
    this.groups.set(group.id, group);
    for (const profile of profiles) {
      const provider = group.createProvider(profile);
      this.providers.set(provider.id, provider);
    }
    return this;
  }

  get(id: string): UnifiedAgentProvider | undefined {
    return this.providers.get(id);
  }

  getGroup(id: string): ProviderGroup | undefined {
    return this.groups.get(id);
  }

  getOrchestrators(): OrchestratorAgent[] {
    return [...this.providers.values()].filter(
      (p): p is OrchestratorAgent =>
        p.capabilities.canPlan && typeof p.generateStructured === "function",
    );
  }

  getWorkers(): WorkerAgent[] {
    return [...this.providers.values()].filter(
      (p): p is WorkerAgent =>
        p.capabilities.canWork && typeof p.executeTask === "function",
    );
  }

  async listAll(): Promise<ProviderEntrySummary[]> {
    const groupHealth = new Map<string, Promise<boolean>>();
    const checkAvailability = (
      provider: UnifiedAgentProvider,
    ): Promise<boolean> => {
      const group = this.groups.get(provider.group);
      if (!group) {
        return provider.healthCheck();
      }
      const existing = groupHealth.get(group.id);
      if (existing) return existing;
      const check = group.healthCheck();
      groupHealth.set(group.id, check);
      return check;
    };

    const entries = [...this.providers.values()];
    return Promise.all(
      entries.map(async (p) => ({
        id: p.id,
        group: p.group,
        model: p.model,
        kind: p.kind,
        capabilities: p.capabilities,
        available: await checkAvailability(p),
      })),
    );
  }

  private async buildGroupSummary(
    group: ProviderGroup,
  ): Promise<ProviderGroupSummary> {
    const available = await group.healthCheck();
    const discoveredModels = available ? await group.discoverModels() : [];
    const registeredModels = [...this.providers.values()]
      .filter((p) => p.group === group.id)
      .map((p) => p.model);

    return {
      id: group.id,
      kind: group.kind,
      available,
      registeredModels,
      discoveredModels,
    };
  }

  async listGroups(): Promise<ProviderGroupSummary[]> {
    return Promise.all(
      [...this.groups.values()].map((group) => this.buildGroupSummary(group)),
    );
  }

  async getGroupSummary(id: string): Promise<ProviderGroupSummary | null> {
    const group = this.groups.get(id);
    if (!group) return null;
    return this.buildGroupSummary(group);
  }
}

const MODEL_DISCOVERY_TIMEOUT_MS = 8_000;

async function runModelDiscoveryCmd(cmd: string[]): Promise<string[]> {
  let proc: ReturnType<typeof Bun.spawn> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  try {
    proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
    timer = setTimeout(() => {
      timedOut = true;
      try {
        proc?.kill();
      } catch {
        return;
      }
    }, MODEL_DISCOVERY_TIMEOUT_MS);

    const out = await new Response(proc.stdout as ReadableStream).text();
    await proc.exited;
    if (timedOut) {
      return [];
    }
    return out
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

const oduGroup = createOpenAIGroup({
  id: "odu",
  baseUrl: appConfig.providers.odu.baseUrl,
  apiKey: process.env.ODU_LLM_API_KEY ?? "",
  defaultCapabilities: appConfig.providers.odu.defaultCapabilities,
});

const codexGroup = createCliGroup({
  id: "codex",
  binary: "codex",
  promptViaStdin: true,
  buildArgs: ({ worktreePath, model, mode }) => [
    ...(model ? ["-m", model] : []),
    "-C",
    worktreePath,
    "-s",
    mode === "read-only" ? "read-only" : "workspace-write",
    "-a",
    "never",
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--color",
    "never",
    "-",
  ],
  buildStructuredArgs: ({ model, schemaPath, outputPath }) => [
    "exec",
    ...(model ? ["-m", model] : []),
    "-s",
    "read-only",
    "--ephemeral",
    "--skip-git-repo-check",
    "--color",
    "never",
    "--output-schema",
    schemaPath,
    "-o",
    outputPath,
    "-",
  ],
  extractUsage: (stdout, stderr) => parseCodexUsage(`${stdout}\n${stderr}`),
  discoverModels: discoverCodexModels,
  defaultCapabilities: appConfig.providers.codex.defaultCapabilities,
});

function extractAgyEnvelopePayload(envelope: {
  structured_output?: unknown;
  response?: string;
  result?: {
    structured_output?: unknown;
    response?: string;
  };
}): unknown {
  const target = envelope.result ?? envelope;
  if (target.structured_output !== undefined) {
    return target.structured_output;
  }
  if (typeof target.response === "string") {
    return JSON.parse(
      target.response.replace(/^```json\s*|\s*```$/g, "").trim(),
    );
  }
  return target;
}

function parseAgyStructuredOutput(raw: string): unknown {
  const trimmed = raw.trim();
  const lines = trimmed.split(/\r?\n/).reverse();
  for (const line of lines) {
    const start = line.indexOf("{");
    if (start < 0) continue;
    try {
      const parsed = JSON.parse(line.slice(start)) as {
        event?: string;
        structured_output?: unknown;
        response?: string;
        result?: {
          structured_output?: unknown;
          response?: string;
        };
      };
      if (
        parsed.event === "result" ||
        parsed.structured_output !== undefined ||
        typeof parsed.response === "string"
      ) {
        return extractAgyEnvelopePayload(parsed);
      }
    } catch {
      continue;
    }
  }
  const jsonStart = trimmed.indexOf("{");
  const jsonText = jsonStart >= 0 ? trimmed.slice(jsonStart) : trimmed;
  const envelope = JSON.parse(jsonText) as {
    structured_output?: unknown;
    response?: string;
    result?: {
      structured_output?: unknown;
      response?: string;
    };
  };
  return extractAgyEnvelopePayload(envelope);
}

const agyGroup = createCliGroup({
  id: "agy",
  binary: "agy",
  buildArgs: ({ prompt, model }) => [
    ...(model ? ["--model", model] : []),
    "--dangerously-skip-permissions",
    "-p",
    prompt,
  ],
  buildStructuredArgs: ({ prompt, model, schemaPath }) => [
    ...(model ? ["--model", model] : []),
    "--mode",
    "plan",
    "--dangerously-skip-permissions",
    "--json-schema",
    schemaPath,
    "--output-format",
    "stream-json",
    "-p",
    `Do not call any tools, run commands, or read files. Respond immediately with ONLY the required JSON.\n\n${prompt}`,
  ],
  parseStructuredOutput: parseAgyStructuredOutput,
  extractUsage: (stdout) => parseAgyUsage(stdout),
  discoverModels: () => runModelDiscoveryCmd(["agy", "models"]),
  defaultCapabilities: appConfig.providers.agy.defaultCapabilities,
});

export const registry = new ProviderRegistry()
  .registerGroup(oduGroup, appConfig.providers.odu.models)
  .registerGroup(agyGroup, appConfig.providers.agy.models)
  .registerGroup(codexGroup, appConfig.providers.codex.models);
