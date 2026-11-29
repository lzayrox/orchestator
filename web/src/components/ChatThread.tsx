import { useState } from "react";
import {
  Activity,
  Check,
  ChevronRight,
  Copy,
  Layers,
  Loader2,
} from "lucide-react";
import type { RunState, TraceSpan } from "../types/workbench";
import { formatDuration } from "../utils/format";
import { Markdown } from "./ui";

interface ChatThreadProps {
  runState: RunState;
  liveElapsedMs: number;
  onOpenTraces: () => void;
}

interface ResolvedAnswer {
  markdown: string;
  label: string;
}

function readStringField(obj: unknown, key: string): string | null {
  if (!obj || typeof obj !== "object") return null;
  const value = (obj as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function resolveFinalAnswer(runState: RunState): ResolvedAnswer | null {
  const { doneEvent, spans } = runState;

  if (doneEvent?.strategy === "direct-answer" && doneEvent.answer.trim()) {
    return {
      markdown: doneEvent.answer.trim(),
      label: doneEvent.model || "Direct Answer",
    };
  }

  const synthSpan = spans.find((s) => s.kind === "synthesis");

  if (
    doneEvent &&
    (doneEvent.strategy === "single-worker" ||
      doneEvent.strategy === "full-dag")
  ) {
    if (synthSpan && synthSpan.status !== "failed") {
      const synthResult = doneEvent.results[synthSpan.id];
      const synthSummary =
        synthResult && synthResult.success !== false
          ? synthResult.summary?.trim() ||
            readStringField(synthSpan.output, "summary")
          : null;
      if (synthSummary) {
        return {
          markdown: synthSummary,
          label: synthSpan.model || "Sintesis",
        };
      }
    }

    const entries = Object.entries(doneEvent.results).filter(
      ([taskId, output]) =>
        taskId !== synthSpan?.id || output.success !== false,
    );
    if (entries.length === 1) {
      const [taskId, output] = entries[0]!;
      const text = output.summary?.trim() || output.error?.trim();
      if (text) {
        const span = spans.find((s) => s.id === taskId);
        return {
          markdown: text,
          label: span?.model || span?.title || "Orchestrator",
        };
      }
    }

    if (entries.length > 1) {
      const spanById = new Map<string, TraceSpan>(spans.map((s) => [s.id, s]));
      const sections = entries
        .map(([taskId, output]) => {
          const text = output.summary?.trim() || output.error?.trim();
          if (!text) return null;
          const title = spanById.get(taskId)?.title ?? taskId;
          return `### ${title}\n\n${text}`;
        })
        .filter((s): s is string => s !== null);

      if (sections.length > 0) {
        return {
          markdown: sections.join("\n\n---\n\n"),
          label: `${entries.length} subtareas`,
        };
      }
    }
  }

  if (synthSpan) {
    const summary = readStringField(synthSpan.output, "summary");
    if (summary) {
      return {
        markdown: summary,
        label: synthSpan.model || "Sintesis",
      };
    }
  }

  const directSpan = spans.find((s) => s.kind === "direct-answer");
  if (directSpan) {
    const answer = readStringField(directSpan.output, "answer");
    if (answer) {
      return {
        markdown: answer,
        label: directSpan.model || "Direct Answer",
      };
    }
  }

  return null;
}

function buildActivitySummary(runState: RunState): string {
  const { status, spans, strategy } = runState;
  const taskSpans = spans.filter(
    (s) => s.kind === "subtask" || s.kind === "synthesis",
  );
  const completedTasks = taskSpans.filter(
    (s) => s.status === "completed",
  ).length;

  if (status === "running") {
    const runningSynth = taskSpans.find(
      (s) => s.kind === "synthesis" && s.status === "running",
    );
    if (runningSynth) {
      return `Sintetizando reporte (${completedTasks}/${taskSpans.length})...`;
    }

    const runningWorkers = taskSpans.filter(
      (s) => s.kind === "subtask" && s.status === "running",
    );
    if (runningWorkers.length === 1) {
      const active = runningWorkers[0]!;
      return taskSpans.length > 1
        ? `${completedTasks}/${taskSpans.length} subtareas · ${active.title}`
        : active.title;
    }
    if (runningWorkers.length > 1) {
      return `${completedTasks}/${taskSpans.length} subtareas · ${runningWorkers.length} en paralelo`;
    }

    if (spans.some((s) => s.kind === "plan" && s.status === "running")) {
      return "Planificando subtareas...";
    }
    if (
      spans.some((s) => s.kind === "direct-answer" && s.status === "running")
    ) {
      return "Generando respuesta...";
    }
    return "Enrutando solicitud...";
  }

  if (taskSpans.length > 0) {
    return `${completedTasks}/${taskSpans.length} ${
      taskSpans.length === 1 ? "subtarea" : "subtareas"
    }`;
  }
  if (strategy === "direct-answer") {
    return "Direct Answer";
  }
  return `${spans.length} ${spans.length === 1 ? "etapa" : "etapas"}`;
}

export function ChatThread({
  runState,
  liveElapsedMs,
  onOpenTraces,
}: ChatThreadProps) {
  const [copied, setCopied] = useState(false);

  const userGoal = runState.request?.userGoal?.trim();
  if (!userGoal) return null;

  const isWaiting = runState.status === "running";
  const answer = resolveFinalAnswer(runState);
  const showActivityPill = isWaiting || runState.spans.length > 0;
  const activitySummary = buildActivitySummary(runState);
  const elapsedLabel = formatDuration(
    isWaiting ? liveElapsedMs : runState.durationMs,
  );

  const handleCopy = async () => {
    if (!answer) return;
    try {
      await navigator.clipboard.writeText(answer.markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <div
          data-waiting={isWaiting}
          className="bubble-user max-w-[78%] rounded-2xl rounded-tr-sm px-4 py-3 text-sm leading-relaxed text-ink whitespace-pre-wrap break-words"
        >
          {userGoal}
        </div>
      </div>

      {showActivityPill && (
        <div className="flex items-center">
          <button
            type="button"
            onClick={onOpenTraces}
            className="group inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-surface/75 px-3 py-1.5 text-xs text-ink-secondary transition-colors hover:border-line-strong hover:bg-surface-elevated/70 hover:text-ink"
          >
            {isWaiting ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-bright" />
            ) : (
              <Layers className="h-3.5 w-3.5 shrink-0 text-ink-muted transition-colors group-hover:text-accent-soft" />
            )}

            <span className="truncate">{activitySummary}</span>

            <span className="shrink-0 font-mono text-[11px] text-ink-faint">
              · {elapsedLabel}
            </span>

            <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-ink-muted transition-colors group-hover:text-accent-bright">
              <span>Ver trazas</span>
              <ChevronRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
            </span>
          </button>
        </div>
      )}

      {answer && (
        <article className="space-y-3">
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-accent/15 text-accent-soft ring-1 ring-accent/25">
              <Activity className="h-3.5 w-3.5" />
            </span>
            <span className="font-medium text-ink-secondary">
              {answer.label}
            </span>
            {runState.durationMs !== null && (
              <span className="font-mono text-[11px] text-ink-faint">
                · {formatDuration(runState.durationMs)}
              </span>
            )}
          </div>

          <div className="pl-8">
            <Markdown content={answer.markdown} />
          </div>

          <div className="flex items-center pl-8 pt-1">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-ink-muted transition-colors hover:bg-surface-elevated hover:text-ink"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-300">Copiado</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copiar</span>
                </>
              )}
            </button>
          </div>
        </article>
      )}
    </div>
  );
}
