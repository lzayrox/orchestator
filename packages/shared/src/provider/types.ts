import { z } from "zod";
import type { ProgressLogEntry } from "../contracts/events";
import type {
  ProviderCapabilities,
  TokenUsage,
  WorkerTaskInput,
  WorkerTaskOutput,
} from "../contracts/provider";

export type ProgressCallback = (entry: ProgressLogEntry) => void;

export interface StructuredGenerationOutput<T> {
  data: T;
  usage?: TokenUsage;
}

export interface BaseAgentProvider {
  readonly id: string;
  readonly group: string;
  readonly model: string;
  readonly kind: "api" | "cli";
  readonly capabilities: ProviderCapabilities;

  healthCheck(): Promise<boolean>;
  listModels?(): Promise<string[]>;
}

export interface OrchestratorAgent extends BaseAgentProvider {
  generateStructured<T extends z.ZodType>(params: {
    systemPrompt: string;
    userPrompt: string;
    schema: T;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  }): Promise<StructuredGenerationOutput<z.infer<T>>>;
}

export interface WorkerAgent extends BaseAgentProvider {
  executeTask(
    input: WorkerTaskInput,
    onProgress?: ProgressCallback,
    signal?: AbortSignal,
  ): Promise<WorkerTaskOutput>;
}

export type UnifiedAgentProvider = BaseAgentProvider &
  Partial<OrchestratorAgent> &
  Partial<WorkerAgent>;
