import OpenAI from "openai";
import { z } from "zod";
import type { ApiRequestParams } from "../../../config/models";
import type { OrchestratorAgent, WorkerAgent } from "../domain/types";
import { loadPrompt } from "../../../prompts/loader";
import { startTimer } from "../../../utils/timer";
import { sumTokenUsage } from "../../../utils/token-usage";
import {
  defaultWorktreeTools,
  type WorktreeToolRegistry,
} from "../tools/tool-registry";
import { preloadTargetFiles } from "../tools/preload-files";
import type { WorktreeToolDefinition } from "../tools/tool.port";
import type {
  ProgressCallback,
  ProviderCapabilities,
  StructuredGenerationOutput,
  TokenUsage,
  WorkerTaskInput,
  WorkerTaskOutput,
} from "@orchestrator/shared";
import {
  emitStructuredProgress,
  extractReasoningText,
} from "./progress-log";

export interface OpenAIAdapterConfig {
  id: string;
  group: string;
  model: string;
  capabilities: ProviderCapabilities;
  apiParams?: ApiRequestParams;
  client?: OpenAI;
  baseUrl?: string;
  apiKey?: string;
  healthCheck?: () => Promise<boolean>;
  tools?: WorktreeToolRegistry;
}

const MAX_HISTORY_CHARS = 120_000;
const MAX_TOOL_STEPS = 12;
const MAX_STRUCTURED_ATTEMPTS = 2;

type StructuredValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: unknown; feedback: string };

function parseAndValidateStructured<T extends z.ZodType>(
  content: string,
  schema: T,
): StructuredValidationResult<z.infer<T>> {
  const cleaned = content.replace(/^```json\s*|\s*```$/g, "").trim();
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch (err) {
    return {
      ok: false,
      error: err,
      feedback: err instanceof Error ? err.message : String(err),
    };
  }

  const validated = schema.safeParse(parsedJson);
  if (!validated.success) {
    return {
      ok: false,
      error: validated.error,
      feedback: validated.error.message,
    };
  }

  return { ok: true, data: validated.data };
}

function toOpenAITools(
  definitions: WorktreeToolDefinition[],
): OpenAI.Chat.Completions.ChatCompletionTool[] {
  return definitions.map((tool) => {
    const { $schema: _ignored, ...parameters } = z.toJSONSchema(
      tool.inputSchema,
    ) as Record<string, unknown>;
    return {
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters,
      },
    };
  });
}

function extractOpenAIUsage(
  usage?: OpenAI.Completions.CompletionUsage,
): TokenUsage | undefined {
  if (!usage) return undefined;
  const cached = usage.prompt_tokens_details?.cached_tokens;
  const thinking = usage.completion_tokens_details?.reasoning_tokens;
  return {
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
    ...(typeof cached === "number" ? { cachedInputTokens: cached } : {}),
    ...(typeof thinking === "number" ? { thinkingTokens: thinking } : {}),
    totalTokens: usage.total_tokens,
  };
}

function compactOldToolMessages(
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
): void {
  const estimateSize = () =>
    messages.reduce((sum, msg) => {
      if (typeof msg.content === "string") return sum + msg.content.length;
      return sum + JSON.stringify(msg.content ?? "").length;
    }, 0);

  if (estimateSize() <= MAX_HISTORY_CHARS) return;

  const preserveFrom = Math.max(2, messages.length - 4);
  for (let i = 2; i < preserveFrom; i++) {
    const msg = messages[i];
    if (
      msg &&
      msg.role === "tool" &&
      typeof msg.content === "string" &&
      msg.content.length > 400
    ) {
      messages[i] = {
        ...msg,
        content: `${msg.content.slice(0, 300)}\n[Earlier tool output compacted to preserve context budget]`,
      };
      if (estimateSize() <= MAX_HISTORY_CHARS) return;
    }
  }
}

const HARMONY_TOOL_SUFFIX_RE = /(commentary|analysis|final)$/i;

export function normalizeToolCallName(
  rawName: string,
  knownToolNames: ReadonlySet<string>,
): string {
  const trimmed = rawName.trim();
  if (knownToolNames.has(trimmed)) {
    return trimmed;
  }
  const withoutPrefix = trimmed.replace(/^functions\./i, "");
  if (knownToolNames.has(withoutPrefix)) {
    return withoutPrefix;
  }
  const withoutSuffix = withoutPrefix.replace(HARMONY_TOOL_SUFFIX_RE, "");
  if (knownToolNames.has(withoutSuffix)) {
    return withoutSuffix;
  }
  return trimmed;
}

export class OpenAICompatibleAdapter implements OrchestratorAgent, WorkerAgent {
  readonly kind = "api" as const;
  readonly id: string;
  readonly group: string;
  readonly model: string;
  readonly capabilities: ProviderCapabilities;
  private readonly apiParams?: ApiRequestParams;
  private readonly client: OpenAI;
  private readonly healthCheckFn?: () => Promise<boolean>;
  private readonly tools: WorktreeToolRegistry;
  private readonly openAITools: OpenAI.Chat.Completions.ChatCompletionTool[];
  private readonly writeNoCommandOpenAITools: OpenAI.Chat.Completions.ChatCompletionTool[];
  private readonly readOnlyOpenAITools: OpenAI.Chat.Completions.ChatCompletionTool[];

  constructor(config: OpenAIAdapterConfig) {
    this.id = config.id;
    this.group = config.group;
    this.model = config.model;
    this.capabilities = config.capabilities;
    this.apiParams = config.apiParams;
    this.healthCheckFn = config.healthCheck;
    this.tools = config.tools ?? defaultWorktreeTools;
    const allToolDefs = this.tools.list();
    this.openAITools = toOpenAITools(allToolDefs);
    this.writeNoCommandOpenAITools = toOpenAITools(
      allToolDefs.filter((tool) => tool.name !== "run_command"),
    );
    this.readOnlyOpenAITools = toOpenAITools(
      allToolDefs.filter((tool) => tool.readOnly),
    );
    this.client =
      config.client ??
      new OpenAI({
        baseURL: config.baseUrl,
        apiKey: config.apiKey,
      });
  }

  async healthCheck(): Promise<boolean> {
    if (this.healthCheckFn) {
      return this.healthCheckFn();
    }
    try {
      await this.client.models.list();
      return true;
    } catch {
      return false;
    }
  }

  async listModels(): Promise<string[]> {
    return [this.model];
  }

  private buildCompletionParams(defaultTemperature?: number): {
    temperature?: number;
    max_tokens?: number;
    reasoning_effort?: "low" | "medium" | "high";
  } {
    const temperature = this.apiParams?.temperature ?? defaultTemperature;
    return {
      ...(temperature !== undefined ? { temperature } : {}),
      ...(this.apiParams?.maxTokens !== undefined
        ? { max_tokens: this.apiParams.maxTokens }
        : {}),
      ...(this.apiParams?.reasoningEffort !== undefined
        ? { reasoning_effort: this.apiParams.reasoningEffort }
        : {}),
    };
  }

  async generateStructured<T extends z.ZodType>(params: {
    systemPrompt: string;
    userPrompt: string;
    schema: T;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  }): Promise<StructuredGenerationOutput<z.infer<T>>> {
    if (params.signal?.aborted) {
      throw new Error(`Structured generation aborted (${this.id}).`);
    }

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      {
        role: "system",
        content: `${params.systemPrompt}\nRespond ONLY with a valid JSON object.`,
      },
      { role: "user", content: params.userPrompt },
    ];
    const usages: Array<TokenUsage | undefined> = [];
    let lastError: unknown;

    for (let attempt = 0; attempt < MAX_STRUCTURED_ATTEMPTS; attempt++) {
      if (params.signal?.aborted) {
        throw new Error(`Structured generation aborted (${this.id}).`);
      }

      emitStructuredProgress(
        params.onProgress,
        "info",
        `generating structured response (attempt ${attempt + 1}/${MAX_STRUCTURED_ATTEMPTS})`,
        this.id,
      );

      const response = await this.client.chat.completions.create(
        {
          model: this.model,
          ...this.buildCompletionParams(0),
          response_format: { type: "json_object" },
          messages,
        },
        { signal: params.signal },
      );

      usages.push(extractOpenAIUsage(response.usage));
      const responseMsg = response.choices[0]?.message;
      const reasoning = extractReasoningText(responseMsg);
      if (reasoning) {
        emitStructuredProgress(params.onProgress, "think", reasoning, this.id);
      }

      const content = responseMsg?.content ?? "{}";
      const validation = parseAndValidateStructured(content, params.schema);

      if (validation.ok) {
        return {
          data: validation.data,
          usage: sumTokenUsage(usages),
        };
      }

      lastError = validation.error;
      if (attempt + 1 < MAX_STRUCTURED_ATTEMPTS) {
        emitStructuredProgress(
          params.onProgress,
          "warn",
          `structured validation failed, retrying: ${validation.feedback}`,
          this.id,
        );
        messages.push(
          { role: "assistant", content },
          {
            role: "user",
            content: `Your previous JSON response failed validation:\n${validation.feedback}\nFix ONLY the invalid fields and respond ONLY with a valid JSON object matching the required schema.`,
          },
        );
      }
    }

    emitStructuredProgress(
      params.onProgress,
      "error",
      lastError instanceof Error ? lastError.message : String(lastError),
      this.id,
    );
    throw lastError;
  }

  async executeTask(
    input: WorkerTaskInput,
    onProgress?: ProgressCallback,
    signal?: AbortSignal,
  ): Promise<WorkerTaskOutput> {
    const clock = startTimer();
    const resolvedModel = input.model ?? this.model;
    const timeoutMs = input.timeoutMs ?? 180_000;

    if (signal?.aborted) {
      return {
        success: false,
        summary: "API worker execution aborted before start.",
        group: this.group,
        model: resolvedModel,
        durationMs: clock.elapsedMs(),
        error: "ABORTED",
      };
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => {
      controller.abort();
    };
    signal?.addEventListener("abort", onExternalAbort, { once: true });
    const stepUsages: Array<TokenUsage | undefined> = [];

    const isReadOnly = input.mode === "read-only";
    const isSynthesis = input.taskKind === "synthesis";
    const maxSteps = isSynthesis ? 1 : (input.maxToolSteps ?? MAX_TOOL_STEPS);
    const commandsDisabled = input.allowCommands === false;
    const activeTools = isSynthesis
      ? undefined
      : isReadOnly
        ? this.readOnlyOpenAITools
        : commandsDisabled
          ? this.writeNoCommandOpenAITools
          : this.openAITools;
    const filesLabel = isReadOnly ? "Files to inspect" : "Target files";
    const modeHeader = isReadOnly
      ? "Mode: read-only (do not create, edit, or delete files)."
      : "Mode: write.";

    const preloaded = await preloadTargetFiles(
      input.worktreePath,
      input.targetFiles,
    );
    const toolSession = this.tools.createSession(preloaded.preloadedFiles);
    if (preloaded.preloadedFiles.length > 0) {
      emitStructuredProgress(
        onProgress,
        "info",
        `preloaded ${preloaded.preloadedFiles.length} file(s): ${preloaded.preloadedFiles.join(", ")}`,
        this.id,
      );
    }

    const baseWorkerPrompt = await loadPrompt(
      input.taskKind === "synthesis" ? "synthesis" : "worker",
    );
    const systemPrompt = [baseWorkerPrompt, input.systemContext]
      .filter(Boolean)
      .join("\n\n");

    const userSections = [
      modeHeader,
      `${filesLabel}: ${input.targetFiles.join(", ") || "discover as needed"}`,
      preloaded.preloadedFiles.length > 0
        ? `Preloaded file contents (complete files below — do NOT call read_files again for these paths):\n\n${preloaded.block}`
        : undefined,
      preloaded.missingFiles.length > 0
        ? isReadOnly
          ? `Target files not found on disk: ${preloaded.missingFiles.join(", ")}`
          : `New target files (do not exist on disk yet — create them directly with edit_files mode="write"; parent directories are created automatically; do NOT call list_files or read_files to search for them): ${preloaded.missingFiles.join(", ")}`
        : undefined,
      preloaded.skippedFiles.length > 0
        ? `Target files not preloaded due to size limits (call read_files if needed): ${preloaded.skippedFiles.join(", ")}`
        : undefined,
      `Task: ${input.instruction}`,
    ].filter(Boolean);

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: userSections.join("\n\n"),
      },
    ];

    try {
      let emptyResponseRetried = false;
      for (let step = 0; step < maxSteps; step++) {
        if (signal?.aborted) {
          return {
            success: false,
            summary: "API worker execution aborted.",
            group: this.group,
            model: resolvedModel,
            durationMs: clock.elapsedMs(),
            usage: sumTokenUsage(stepUsages),
            error: "ABORTED",
          };
        }

        if (timedOut || controller.signal.aborted) {
          return {
            success: false,
            summary: `API worker timed out after ${timeoutMs}ms.`,
            group: this.group,
            model: resolvedModel,
            durationMs: clock.elapsedMs(),
            usage: sumTokenUsage(stepUsages),
            error: `TIMEOUT_EXCEEDED (${timeoutMs}ms)`,
          };
        }

        compactOldToolMessages(messages);
        const isFinalStep = step === maxSteps - 1;
        if (isFinalStep && step > 0 && activeTools) {
          messages.push({
            role: "user",
            content:
              "Tool budget reached. Provide your complete final response now based on all findings gathered so far without calling any more tools.",
          });
        }
        const toolsForStep = isFinalStep ? undefined : activeTools;
        const res = await this.client.chat.completions.create(
          {
            model: resolvedModel,
            ...this.buildCompletionParams(),
            messages,
            ...(toolsForStep ? { tools: toolsForStep } : {}),
          },
          { signal: controller.signal },
        );
        stepUsages.push(extractOpenAIUsage(res.usage));

        const msg = res.choices[0]?.message;
        if (!msg) break;
        const reasoning = extractReasoningText(msg);
        if (reasoning) {
          emitStructuredProgress(onProgress, "think", reasoning, this.id);
        }
        messages.push(msg);

        if (!msg.tool_calls || msg.tool_calls.length === 0) {
          const trimmedContent = msg.content?.trim() ?? "";
          if (
            !trimmedContent &&
            !emptyResponseRetried &&
            !signal?.aborted &&
            !timedOut &&
            !controller.signal.aborted
          ) {
            emptyResponseRetried = true;
            emitStructuredProgress(
              onProgress,
              "warn",
              "Model returned an empty final response; requesting tool-free summary...",
              this.id,
            );
            messages.push({
              role: "user",
              content:
                "Your previous response was empty. Provide your complete final summary now based on the inspected files without calling any tools.",
            });
            const retryRes = await this.client.chat.completions.create(
              {
                model: resolvedModel,
                ...this.buildCompletionParams(),
                messages,
              },
              { signal: controller.signal },
            );
            stepUsages.push(extractOpenAIUsage(retryRes.usage));
            const retryContent = retryRes.choices[0]?.message?.content?.trim();
            if (retryContent) {
              return {
                success: true,
                summary: retryContent,
                group: this.group,
                model: resolvedModel,
                durationMs: clock.elapsedMs(),
                usage: sumTokenUsage(stepUsages),
              };
            }
          }

          return {
            success: true,
            summary: trimmedContent || "Task completed.",
            group: this.group,
            model: resolvedModel,
            durationMs: clock.elapsedMs(),
            usage: sumTokenUsage(stepUsages),
          };
        }

        for (const call of msg.tool_calls) {
          if (signal?.aborted) {
            return {
              success: false,
              summary: "API worker execution aborted.",
              group: this.group,
              model: resolvedModel,
              durationMs: clock.elapsedMs(),
              usage: sumTokenUsage(stepUsages),
              error: "ABORTED",
            };
          }
          if (call.type !== "function") continue;
          const knownToolNames = new Set(
            this.tools.list().map((tool) => tool.name),
          );
          const toolName = normalizeToolCallName(
            call.function.name,
            knownToolNames,
          );
          let args: Record<string, unknown>;
          try {
            const parsed = JSON.parse(call.function.arguments || "{}") as unknown;
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              throw new Error("Tool arguments must be a JSON object.");
            }
            args = parsed as Record<string, unknown>;
          } catch (parseErr) {
            const reason =
              parseErr instanceof Error ? parseErr.message : String(parseErr);
            emitStructuredProgress(
              onProgress,
              "warn",
              `malformed tool arguments for ${toolName}: ${reason}`,
              this.id,
            );
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              content: `Error: Invalid JSON arguments for tool "${toolName}" (${reason}). Retry with a valid tool name and valid JSON object arguments.`,
            });
            continue;
          }
          emitStructuredProgress(
            onProgress,
            "tool",
            this.tools.formatProgressLabel(toolName, args),
            this.id,
          );

          let output: string;
          if (isReadOnly && !this.tools.isReadOnly(toolName)) {
            output = `Tool ${toolName} is disabled in read-only mode.`;
          } else if (commandsDisabled && toolName === "run_command") {
            output =
              "Tool run_command is disabled during standard DAG implementation; automated verification runs after all subtasks complete.";
          } else {
            const execution = await toolSession.execute(
              input.worktreePath,
              toolName,
              args,
              controller.signal,
            );
            if (execution.warning) {
              emitStructuredProgress(
                onProgress,
                "warn",
                execution.warning,
                this.id,
              );
            }
            output = execution.output;
          }

          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: output,
          });
        }
      }

      if (!signal?.aborted && !timedOut && !controller.signal.aborted) {
        compactOldToolMessages(messages);
        messages.push({
          role: "user",
          content:
            "Tool call budget reached. Provide your final answer now using only the verified evidence already gathered in this session.",
        });
        const finalRes = await this.client.chat.completions.create(
          {
            model: resolvedModel,
            ...this.buildCompletionParams(),
            messages,
          },
          { signal: controller.signal },
        );
        stepUsages.push(extractOpenAIUsage(finalRes.usage));
        const finalContent = finalRes.choices[0]?.message?.content?.trim();
        if (finalContent) {
          return {
            success: true,
            summary: finalContent,
            group: this.group,
            model: resolvedModel,
            durationMs: clock.elapsedMs(),
            usage: sumTokenUsage(stepUsages),
          };
        }
      }

      return {
        success: false,
        summary: "Maximum tool-calling iterations reached without completion.",
        group: this.group,
        model: resolvedModel,
        durationMs: clock.elapsedMs(),
        usage: sumTokenUsage(stepUsages),
        error: "MAX_STEPS_EXCEEDED",
      };
    } catch (err) {
      const durationMs = clock.elapsedMs();
      const usage = sumTokenUsage(stepUsages);
      if (signal?.aborted) {
        return {
          success: false,
          summary: "API worker execution aborted.",
          group: this.group,
          model: resolvedModel,
          durationMs,
          usage,
          error: "ABORTED",
        };
      }
      if (timedOut || controller.signal.aborted) {
        return {
          success: false,
          summary: `API worker timed out after ${timeoutMs}ms.`,
          group: this.group,
          model: resolvedModel,
          durationMs,
          usage,
          error: `TIMEOUT_EXCEEDED (${timeoutMs}ms)`,
        };
      }
      return {
        success: false,
        summary: "API worker execution failed.",
        group: this.group,
        model: resolvedModel,
        durationMs,
        usage,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  async streamChat(params: {
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
    reasoningEffort?: "low" | "medium" | "high";
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
    onDelta?: (delta: string) => void;
    onThink?: (delta: string) => void;
  }): Promise<{
    content: string;
    thinking: string;
    durationMs: number;
    usage?: TokenUsage;
  }> {
    const clock = startTimer();
    const completionParams: {
      temperature?: number;
      max_tokens?: number;
      reasoning_effort?: "low" | "medium" | "high";
    } = {};

    const resolvedTemp = params.temperature ?? this.apiParams?.temperature;
    if (resolvedTemp !== undefined) {
      completionParams.temperature = resolvedTemp;
    }
    if (params.maxTokens !== undefined) {
      completionParams.max_tokens = params.maxTokens;
    }
    if (params.reasoningEffort !== undefined) {
      completionParams.reasoning_effort = params.reasoningEffort;
    }

    const stream = await this.client.chat.completions.create(
      {
        model: this.model,
        ...completionParams,
        messages: params.messages,
        stream: true,
        stream_options: { include_usage: true },
      },
      { signal: params.signal },
    );

    let content = "";
    let thinking = "";
    let usage: TokenUsage | undefined;

    for await (const chunk of stream) {
      if (chunk.usage) {
        usage = extractOpenAIUsage(chunk.usage);
      }
      const delta = chunk.choices[0]?.delta as
        | {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
          }
        | undefined;
      if (!delta) continue;

      const thinkChunk =
        typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : typeof delta.reasoning === "string"
            ? delta.reasoning
            : "";
      if (thinkChunk) {
        thinking += thinkChunk;
        params.onThink?.(thinkChunk);
      }

      if (typeof delta.content === "string" && delta.content.length > 0) {
        content += delta.content;
        params.onDelta?.(delta.content);
      }
    }

    return {
      content,
      thinking,
      durationMs: clock.elapsedMs(),
      usage,
    };
  }
}
