import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { CliFlagsConfig } from "../../../config/models";
import type { OrchestratorAgent, WorkerAgent } from "../domain/types";
import { startTimer } from "../../../utils/timer";
import type {
  ProgressCallback,
  ProviderCapabilities,
  StructuredGenerationOutput,
  TaskMode,
  TokenUsage,
  WorkerTaskInput,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import {
  createCliStreamProgressForwarder,
  emitStructuredProgress,
} from "./progress-log";

export interface CliBuildArgsInput {
  prompt: string;
  worktreePath: string;
  model?: string;
  mode?: TaskMode;
  flags?: string[];
}

export interface CliBuildStructuredArgsInput {
  prompt: string;
  model?: string;
  schemaPath: string;
  outputPath: string;
  flags?: string[];
}

export interface CliAdapterConfig {
  id: string;
  group: string;
  model: string;
  binary: string;
  buildArgs: (input: CliBuildArgsInput) => string[];
  buildStructuredArgs?: (input: CliBuildStructuredArgsInput) => string[];
  flags?: CliFlagsConfig;
  promptViaStdin?: boolean;
  parseStructuredOutput?: (raw: string) => unknown;
  extractUsage?: (stdout: string, stderr: string) => TokenUsage | undefined;
  discoverModels?: () => Promise<string[]>;
  healthCheck?: () => Promise<boolean>;
  capabilities: ProviderCapabilities;
}

export function selectCliFlagsForWork(
  flags: CliFlagsConfig | undefined,
  mode?: TaskMode,
): string[] {
  if (!flags) return [];
  const modeFlags = mode === "read-only" ? flags.readOnly : flags.write;
  return [
    ...(flags.common ?? []),
    ...(flags.work ?? []),
    ...(modeFlags ?? []),
  ];
}

export function selectCliFlagsForStructured(
  flags: CliFlagsConfig | undefined,
): string[] {
  if (!flags) return [];
  return [...(flags.common ?? []), ...(flags.structured ?? [])];
}

const STRUCTURED_TIMEOUT_MS = 120_000;
const FORCE_KILL_GRACE_MS = 5_000;
const STDERR_SUMMARY_TAIL_CHARS = 1_500;

function tailText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `...\n${trimmed.slice(-maxChars)}`;
}

function killProcessGracefully(
  proc: { kill: (signal: "SIGTERM" | "SIGKILL") => void },
): () => void {
  try {
    proc.kill("SIGTERM");
  } catch {}
  const forceKillId = setTimeout(() => {
    try {
      proc.kill("SIGKILL");
    } catch {}
  }, FORCE_KILL_GRACE_MS);

  return () => {
    clearTimeout(forceKillId);
  };
}

function startProcessTimeout(
  proc: { kill: (signal: "SIGTERM" | "SIGKILL") => void },
  timeoutMs: number,
  onTimeout: () => void,
): () => void {
  let cancelForceKill: (() => void) | undefined;
  const timeoutId = setTimeout(() => {
    onTimeout();
    cancelForceKill = killProcessGracefully(proc);
  }, timeoutMs);

  return () => {
    clearTimeout(timeoutId);
    cancelForceKill?.();
  };
}

function toStrictJsonSchema(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(toStrictJsonSchema);
  }
  if (!node || typeof node !== "object") {
    return node;
  }

  const record = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    if (key === "$schema" || key === "default") continue;
    out[key] = toStrictJsonSchema(value);
  }

  if (
    out.type === "object" &&
    out.properties &&
    typeof out.properties === "object"
  ) {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties as Record<string, unknown>);
  }

  return out;
}

async function readStreamWithProgress(
  stream: ReadableStream<Uint8Array>,
  onChunk?: (chunk: string) => void,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const decoded = decoder.decode(value, { stream: true });
      if (decoded) {
        output += decoded;
        onChunk?.(decoded);
      }
    }
    const trailing = decoder.decode();
    if (trailing) {
      output += trailing;
      onChunk?.(trailing);
    }
    return output;
  } finally {
    reader.releaseLock();
  }
}

export class CliWorkerAdapter
  implements WorkerAgent, Partial<OrchestratorAgent>
{
  readonly kind = "cli" as const;
  readonly id: string;
  readonly group: string;
  readonly model: string;
  readonly capabilities: ProviderCapabilities;
  readonly generateStructured?: OrchestratorAgent["generateStructured"];
  private readonly binary: string;
  private readonly buildArgs: CliAdapterConfig["buildArgs"];
  private readonly flags?: CliFlagsConfig;
  private readonly promptViaStdin: boolean;
  private readonly extractUsage?: CliAdapterConfig["extractUsage"];
  private readonly discoverModels?: () => Promise<string[]>;
  private readonly healthCheckFn?: () => Promise<boolean>;

  constructor(config: CliAdapterConfig) {
    this.id = config.id;
    this.group = config.group;
    this.model = config.model;
    this.binary = config.binary;
    this.buildArgs = config.buildArgs;
    this.flags = config.flags;
    this.promptViaStdin = config.promptViaStdin ?? false;
    this.extractUsage = config.extractUsage;
    this.discoverModels = config.discoverModels;
    this.healthCheckFn = config.healthCheck;
    this.capabilities = config.capabilities;

    if (config.buildStructuredArgs) {
      const buildStructuredArgs = config.buildStructuredArgs;
      this.generateStructured = async <T extends z.ZodType>(params: {
        systemPrompt: string;
        userPrompt: string;
        schema: T;
        signal?: AbortSignal;
        onProgress?: ProgressCallback;
      }): Promise<StructuredGenerationOutput<z.infer<T>>> => {
        if (params.signal?.aborted) {
          throw new Error(`CLI structured generation aborted (${this.id}).`);
        }

        const runId = crypto.randomUUID();
        const schemaPath = join(tmpdir(), `orch-schema-${runId}.json`);
        const outputPath = join(tmpdir(), `orch-out-${runId}.json`);
        const cliModel = this.model === "default" ? undefined : this.model;
        const strictSchema = toStrictJsonSchema(z.toJSONSchema(params.schema));

        await Bun.write(schemaPath, JSON.stringify(strictSchema));

        const prompt = `${params.systemPrompt}\n\n${params.userPrompt}`;
        const args = buildStructuredArgs({
          prompt,
          model: cliModel,
          schemaPath,
          outputPath,
          flags: selectCliFlagsForStructured(this.flags),
        });

        const proc = Bun.spawn([this.binary, ...args], {
          cwd: tmpdir(),
          stdin: this.promptViaStdin ? new Response(prompt) : "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });

        emitStructuredProgress(
          params.onProgress,
          "info",
          `started ${this.binary} (structured, timeout: ${STRUCTURED_TIMEOUT_MS}ms)`,
          this.id,
        );

        let timedOut = false;
        let aborted = false;
        let cancelAbortKill: (() => void) | undefined;
        const onAbort = () => {
          aborted = true;
          emitStructuredProgress(
            params.onProgress,
            "warn",
            "abort requested, sending SIGTERM",
            this.id,
          );
          cancelAbortKill = killProcessGracefully(proc);
        };
        if (params.signal?.aborted) {
          onAbort();
        } else {
          params.signal?.addEventListener("abort", onAbort, { once: true });
        }

        const cancelTimeout = startProcessTimeout(
          proc,
          STRUCTURED_TIMEOUT_MS,
          () => {
            timedOut = true;
            emitStructuredProgress(
              params.onProgress,
              "warn",
              `timeout reached (${STRUCTURED_TIMEOUT_MS}ms), sending SIGTERM`,
              this.id,
            );
          },
        );

        const stdoutForwarder = createCliStreamProgressForwarder(
          params.onProgress,
          this.id,
          "stdout",
        );
        const stderrForwarder = createCliStreamProgressForwarder(
          params.onProgress,
          this.id,
          "stderr",
        );

        try {
          const [stdout, stderr] = await Promise.all([
            readStreamWithProgress(proc.stdout, (c) => stdoutForwarder.push(c)),
            readStreamWithProgress(proc.stderr, (c) => stderrForwarder.push(c)),
          ]);
          stdoutForwarder.flush();
          stderrForwarder.flush();
          const exitCode = await proc.exited;

          if (aborted) {
            throw new Error(`CLI structured generation aborted (${this.id}).`);
          }

          if (timedOut) {
            const detail = tailText(stderr || stdout, STDERR_SUMMARY_TAIL_CHARS);
            throw new Error(
              detail
                ? `CLI structured generation timed out after ${STRUCTURED_TIMEOUT_MS}ms (${this.id}): ${detail}`
                : `CLI structured generation timed out after ${STRUCTURED_TIMEOUT_MS}ms (${this.id}).`,
            );
          }

          if (exitCode !== 0) {
            throw new Error(
              `CLI structured generation failed (${this.id}): ${stderr.trim() || stdout.trim() || `Process exited with code ${exitCode}`}`,
            );
          }

          const outputFile = Bun.file(outputPath);
          const raw = (await outputFile.exists())
            ? await outputFile.text()
            : stdout;
          const payload = config.parseStructuredOutput
            ? config.parseStructuredOutput(raw)
            : JSON.parse(raw.replace(/^```json\s*|\s*```$/g, "").trim());
          return {
            data: params.schema.parse(payload),
            usage: this.extractUsage?.(stdout, stderr),
          };
        } finally {
          cancelTimeout();
          cancelAbortKill?.();
          params.signal?.removeEventListener("abort", onAbort);
          await Promise.all([
            rm(schemaPath, { force: true }),
            rm(outputPath, { force: true }),
          ]);
        }
      };
    }
  }

  async healthCheck(): Promise<boolean> {
    if (this.healthCheckFn) {
      return this.healthCheckFn();
    }
    return Bun.which(this.binary) !== null;
  }

  async listModels(): Promise<string[]> {
    if (!this.discoverModels) return [this.model];
    const raw = await this.discoverModels();
    return raw
      .map((line) => line.split("\t")[0]?.trim() ?? "")
      .filter(Boolean);
  }

  async executeTask(
    input: WorkerTaskInput,
    onProgress?: ProgressCallback,
    signal?: AbortSignal,
  ): Promise<WorkerTaskOutput> {
    const clock = startTimer();
    const resolvedModel = input.model ?? this.model;
    const cliModel = resolvedModel === "default" ? undefined : resolvedModel;
    const timeoutMs = input.timeoutMs ?? 180_000;

    if (signal?.aborted) {
      return {
        success: false,
        summary: "CLI worker aborted before start.",
        group: this.group,
        model: resolvedModel,
        durationMs: clock.elapsedMs(),
        error: "ABORTED",
      };
    }

    const isReadOnly = input.mode === "read-only";
    const filesLabel = isReadOnly ? "Files to inspect" : "Target files";
    const prompt = [
      input.systemContext,
      isReadOnly
        ? "Mode: read-only. Do not modify files or run mutating commands."
        : undefined,
      `${filesLabel}: ${input.targetFiles.join(", ") || "discover as needed"}`,
      `Task: ${input.instruction}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const args = this.buildArgs({
      prompt,
      worktreePath: input.worktreePath,
      model: cliModel,
      mode: input.mode,
      flags: selectCliFlagsForWork(this.flags, input.mode),
    });

    const proc = Bun.spawn([this.binary, ...args], {
      cwd: input.worktreePath,
      stdin: this.promptViaStdin ? new Response(prompt) : "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });

    emitStructuredProgress(
      onProgress,
      "info",
      `started ${this.binary} in ${input.worktreePath} (timeout: ${timeoutMs}ms)`,
      this.id,
    );

    let timedOut = false;
    let aborted = false;
    let cancelAbortKill: (() => void) | undefined;
    const onAbort = () => {
      aborted = true;
      emitStructuredProgress(
        onProgress,
        "warn",
        "abort requested, sending SIGTERM",
        this.id,
      );
      cancelAbortKill = killProcessGracefully(proc);
    };
    if (signal?.aborted) {
      onAbort();
    } else {
      signal?.addEventListener("abort", onAbort, { once: true });
    }

    const cancelTimeout = startProcessTimeout(proc, timeoutMs, () => {
      timedOut = true;
      emitStructuredProgress(
        onProgress,
        "warn",
        `timeout reached (${timeoutMs}ms), sending SIGTERM`,
        this.id,
      );
    });

    const stdoutForwarder = createCliStreamProgressForwarder(
      onProgress,
      this.id,
      "stdout",
    );
    const stderrForwarder = createCliStreamProgressForwarder(
      onProgress,
      this.id,
      "stderr",
    );

    try {
      const [stdout, stderr] = await Promise.all([
        readStreamWithProgress(proc.stdout, (c) => stdoutForwarder.push(c)),
        readStreamWithProgress(proc.stderr, (c) => stderrForwarder.push(c)),
      ]);
      stdoutForwarder.flush();
      stderrForwarder.flush();
      const exitCode = await proc.exited;
      const durationMs = clock.elapsedMs();
      const usage = this.extractUsage?.(stdout, stderr);

      if (aborted) {
        const stderrTail = tailText(stderr, STDERR_SUMMARY_TAIL_CHARS);
        const partialOutput = stdout.trim() || stderrTail;
        return {
          success: false,
          summary: partialOutput
            ? `CLI worker aborted.\n\nLast output:\n${partialOutput}`
            : "CLI worker aborted.",
          group: this.group,
          model: resolvedModel,
          durationMs,
          usage,
          error: "ABORTED",
        };
      }

      if (timedOut) {
        const stderrTail = tailText(stderr, STDERR_SUMMARY_TAIL_CHARS);
        const partialOutput = stdout.trim() || stderrTail;
        return {
          success: false,
          summary: partialOutput
            ? `CLI worker timed out after ${timeoutMs}ms.\n\nLast output:\n${partialOutput}`
            : `CLI worker timed out after ${timeoutMs}ms with no output.`,
          group: this.group,
          model: resolvedModel,
          durationMs,
          usage,
          error: `TIMEOUT_EXCEEDED (${timeoutMs}ms)`,
        };
      }

      if (exitCode !== 0) {
        const failureDetail =
          stderr.trim() || stdout.trim() || `Process exited with code ${exitCode}`;
        return {
          success: false,
          summary:
            stdout.trim() ||
            tailText(stderr, STDERR_SUMMARY_TAIL_CHARS) ||
            failureDetail,
          group: this.group,
          model: resolvedModel,
          durationMs,
          usage,
          error: failureDetail,
        };
      }

      return {
        success: true,
        summary: stdout.trim() || stderr.trim(),
        group: this.group,
        model: resolvedModel,
        durationMs,
        usage,
      };
    } finally {
      cancelTimeout();
      cancelAbortKill?.();
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
