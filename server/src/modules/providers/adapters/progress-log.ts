import type {
  LogEntryType,
  ProgressCallback,
  ProgressLogEntry,
} from "@orchestrator/shared";

export function emitStructuredProgress(
  onProgress: ProgressCallback | undefined,
  type: LogEntryType,
  text: string,
  source?: string,
): void {
  if (!onProgress) return;
  const trimmed = text.trim();
  if (!trimmed) return;
  const entry: ProgressLogEntry = {
    type,
    text: trimmed,
    timestamp: Date.now(),
    ...(source ? { source } : {}),
  };
  onProgress(entry);
}

export function extractReasoningText(message: unknown): string | null {
  if (!message || typeof message !== "object") return null;
  const record = message as Record<string, unknown>;
  const candidate =
    record.reasoning_content ?? record.reasoning ?? record.thinking;
  if (typeof candidate === "string" && candidate.trim()) {
    return candidate.trim();
  }
  return null;
}

export function classifyCliLine(
  line: string,
  streamKind: "stdout" | "stderr",
  inThinkingBlock: boolean,
): LogEntryType {
  const trimmed = line.trim();
  if (/^\[(think|thinking)\]/i.test(trimmed) || /^(thinking|thought|reasoning):?\s*$/i.test(trimmed)) {
    return "think";
  }
  if (/\b(error|failed|exception|fatal|traceback)\b/i.test(trimmed) || /^ERR\b/i.test(trimmed)) {
    return "error";
  }
  if (/\b(warn|warning|retry|retrying|timeout|aborted|sigterm)\b/i.test(trimmed)) {
    return "warn";
  }
  if (
    /^\[(tool|exec)\]/i.test(trimmed) ||
    /^(exec|tool|calling|bash|shell|read_files|list_files|search_code|edit_files|applying patch)\b/i.test(
      trimmed,
    ) ||
    /^[\$>]\s+/.test(trimmed)
  ) {
    return "tool";
  }
  if (
    /^\[.*\]/.test(trimmed) ||
    /^(started |preloaded |tokens used|session id:|workdir:|model:|provider:|codex\b|mcp\b)/i.test(
      trimmed,
    )
  ) {
    return "info";
  }
  if (inThinkingBlock) {
    return "think";
  }
  return streamKind === "stdout" ? "output" : "info";
}

interface AgyStreamEvent {
  event?: string;
  conversation_id?: string;
  error?: string;
  step_update?: {
    step_index?: number;
    state?: string;
    step_type?: string;
    text_delta?: string;
    thinking_delta?: string;
    thinking?: string;
    tool_name?: string;
    duration_seconds?: number;
    error?: string;
  };
  result?: {
    status?: string;
    num_turns?: number;
    duration_seconds?: number;
    error?: string;
  };
}

function tryParseAgyStreamEvent(line: string): AgyStreamEvent | null {
  if (!line.startsWith("{") || !line.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(line) as AgyStreamEvent;
    if (typeof parsed.event === "string") {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function createCliStreamProgressForwarder(
  onProgress: ProgressCallback | undefined,
  source: string,
  streamKind: "stdout" | "stderr",
): {
  push: (chunk: string) => void;
  flush: () => void;
} {
  let buffer = "";
  let inThinkingBlock = false;
  let inEchoedUserBlock = false;
  let jsonBraceDepth = 0;
  let thinkingBuffer = "";
  const seenToolSteps = new Set<number>();

  const flushThinking = () => {
    if (thinkingBuffer.trim()) {
      emitStructuredProgress(onProgress, "think", thinkingBuffer, source);
    }
    thinkingBuffer = "";
  };

  const handleAgyEvent = (ev: AgyStreamEvent) => {
    if (ev.event === "init") {
      emitStructuredProgress(
        onProgress,
        "info",
        ev.conversation_id
          ? `session initialized (${ev.conversation_id})`
          : "session initialized",
        source,
      );
      return;
    }
    if (ev.event === "error") {
      flushThinking();
      emitStructuredProgress(
        onProgress,
        "error",
        ev.error ?? "CLI stream error",
        source,
      );
      return;
    }
    if (ev.event === "step_update" && ev.step_update) {
      const su = ev.step_update;
      const thinkChunk = su.thinking_delta ?? su.thinking;
      if (typeof thinkChunk === "string" && thinkChunk.length > 0) {
        thinkingBuffer += thinkChunk;
        if (thinkingBuffer.includes("\n")) {
          const parts = thinkingBuffer.split(/\r?\n/);
          thinkingBuffer = parts.pop() ?? "";
          for (const part of parts) {
            if (part.trim()) {
              emitStructuredProgress(onProgress, "think", part, source);
            }
          }
        }
      }
      if (su.error || su.state === "ERROR") {
        flushThinking();
        emitStructuredProgress(
          onProgress,
          "error",
          su.error ?? `step ${su.step_index ?? "?"} failed`,
          source,
        );
        return;
      }
      const stepType = su.step_type ?? "";
      if (
        stepType &&
        stepType !== "user_input" &&
        stepType !== "agent_response"
      ) {
        const idx = su.step_index ?? -1;
        if (!seenToolSteps.has(idx)) {
          seenToolSteps.add(idx);
          flushThinking();
          emitStructuredProgress(
            onProgress,
            "tool",
            su.tool_name ?? stepType,
            source,
          );
        }
        return;
      }
      if (su.state === "DONE" && stepType === "agent_response") {
        flushThinking();
        if (typeof su.duration_seconds === "number") {
          emitStructuredProgress(
            onProgress,
            "info",
            `step ${su.step_index ?? 1} done (${su.duration_seconds.toFixed(2)}s)`,
            source,
          );
        }
      }
      return;
    }
    if (ev.event === "result" && ev.result) {
      flushThinking();
      const status = ev.result.status ?? "DONE";
      const isSuccess = status.toUpperCase() === "SUCCESS";
      const turns = ev.result.num_turns ?? 1;
      const dur =
        typeof ev.result.duration_seconds === "number"
          ? `, ${ev.result.duration_seconds.toFixed(2)}s`
          : "";
      emitStructuredProgress(
        onProgress,
        isSuccess ? "info" : "error",
        ev.result.error ?? `completed (${status}, ${turns} turn(s)${dur})`,
        source,
      );
    }
  };

  const emitLine = (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    if (streamKind === "stdout") {
      const agyEvent = tryParseAgyStreamEvent(trimmed);
      if (agyEvent) {
        handleAgyEvent(agyEvent);
        return;
      }
    }
    if (/^-{4,}$/.test(trimmed)) {
      return;
    }
    if (/^user$/i.test(trimmed)) {
      inEchoedUserBlock = true;
      inThinkingBlock = false;
      return;
    }
    if (/^(thinking|reasoning)$/i.test(trimmed)) {
      inEchoedUserBlock = false;
      inThinkingBlock = true;
      return;
    }
    if (/^(exec|codex|tokens used|assistant|output|mcp startup)$/i.test(trimmed)) {
      inEchoedUserBlock = false;
      inThinkingBlock = false;
    }
    if (inEchoedUserBlock) {
      return;
    }
    if (jsonBraceDepth > 0) {
      for (const ch of trimmed) {
        if (ch === "{") jsonBraceDepth += 1;
        else if (ch === "}") jsonBraceDepth = Math.max(0, jsonBraceDepth - 1);
      }
      return;
    }
    if (trimmed === "{") {
      jsonBraceDepth = 1;
      return;
    }
    if (
      /^(OpenAI Codex v|workdir:|approval:|sandbox:|reasoning effort:|reasoning summaries:|provider:|Reading additional input from stdin|hook:|codex$)/i.test(
        trimmed,
      )
    ) {
      return;
    }
    const type = classifyCliLine(trimmed, streamKind, inThinkingBlock);
    if (type !== "think") {
      inThinkingBlock = false;
    }
    emitStructuredProgress(onProgress, type, trimmed, source);
  };

  return {
    push(chunk: string) {
      if (!onProgress) return;
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        emitLine(line);
      }
    },
    flush() {
      if (!onProgress) return;
      if (buffer.trim()) {
        emitLine(buffer);
      }
      buffer = "";
      flushThinking();
    },
  };
}
