import { AlertCircle } from "lucide-react";
import type { DoneEvent, SessionStrategy } from "@orchestrator/shared";
import type { RunState, RunStatus } from "@/types/run";
import type { TraceSpan } from "@/types/trace";
import { formatDuration } from "@/utils/format";
import { ActivityTimeline } from "./ActivityTimeline";
import { CopyButton, Markdown } from "./ui";

interface ChatThreadProps {
  runState: RunState;
  liveElapsedMs: number;
  onOpenTraces: (turnId: string | null) => void;
}

interface TurnRenderData {
  id: string;
  userGoal: string;
  status: RunStatus;
  strategy: SessionStrategy | null;
  durationMs: number | null;
  doneEvent: DoneEvent | null;
  errorMessage: string | null;
  spans: TraceSpan[];
  isActive: boolean;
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

function nestMarkdownHeadings(markdown: string, minTargetLevel: number): string {
  const lines = markdown.split("\n");
  let inFence = false;
  let minFound = Infinity;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,6})\s+/.exec(line);
    if (match?.[1]) {
      minFound = Math.min(minFound, match[1].length);
    }
  }

  if (!Number.isFinite(minFound) || minFound >= minTargetLevel) {
    return markdown;
  }

  const shift = minTargetLevel - minFound;
  inFence = false;
  return lines
    .map((line) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line.replace(/^(#{1,6})(\s+)/, (_full, hashes: string, space: string) => {
        const nextLevel = Math.min(6, hashes.length + shift);
        return `${"#".repeat(nextLevel)}${space}`;
      });
    })
    .join("\n");
}

function resolveFinalAnswer(turn: TurnRenderData): ResolvedAnswer | null {
  const { doneEvent, spans } = turn;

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
          label: synthSpan.model || "Synthesis",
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
          const nestedBody = nestMarkdownHeadings(text, 3);
          return `## ${title}\n\n${nestedBody}`;
        })
        .filter((s): s is string => s !== null);

      if (sections.length > 0) {
        return {
          markdown: sections.join("\n\n---\n\n"),
          label: `${entries.length} subtasks`,
        };
      }
    }
  }

  if (
    synthSpan &&
    synthSpan.status !== "failed" &&
    synthSpan.status !== "skipped"
  ) {
    const summary = readStringField(synthSpan.output, "summary");
    if (summary) {
      return {
        markdown: summary,
        label: synthSpan.model || "Synthesis",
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

function buildActivitySummary(turn: TurnRenderData): string {
  const { status, spans, strategy } = turn;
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
      return `Synthesizing report (${completedTasks}/${taskSpans.length})...`;
    }

    const runningWorkers = taskSpans.filter(
      (s) => s.kind === "subtask" && s.status === "running",
    );
    if (runningWorkers.length === 1) {
      const active = runningWorkers[0]!;
      return taskSpans.length > 1
        ? `${completedTasks}/${taskSpans.length} subtasks · ${active.title}`
        : active.title;
    }
    if (runningWorkers.length > 1) {
      return `${completedTasks}/${taskSpans.length} subtasks · ${runningWorkers.length} in parallel`;
    }

    if (spans.some((s) => s.kind === "plan" && s.status === "running")) {
      return "Planning subtasks...";
    }
    if (
      spans.some((s) => s.kind === "direct-answer" && s.status === "running")
    ) {
      return "Generating answer...";
    }
    return "Routing request...";
  }

  if (taskSpans.length > 0) {
    return `${completedTasks}/${taskSpans.length} ${
      taskSpans.length === 1 ? "subtask" : "subtasks"
    }`;
  }
  if (strategy === "direct-answer") {
    return "Direct Answer";
  }
  return `${spans.length} ${spans.length === 1 ? "stage" : "stages"}`;
}

function TurnBlock({
  turn,
  liveElapsedMs,
  onOpenTraces,
}: {
  turn: TurnRenderData;
  liveElapsedMs: number;
  onOpenTraces: () => void;
}) {
  const isWaiting = turn.isActive && turn.status === "running";
  const answer = resolveFinalAnswer(turn);
  const showActivityPill = isWaiting || turn.spans.length > 0;
  const activitySummary = buildActivitySummary(turn);
  const elapsedLabel = formatDuration(
    isWaiting ? liveElapsedMs : turn.durationMs,
  );

  return (
    <div className="space-y-5">
      <div className="ui-message-enter flex justify-end">
        <div
          data-waiting={isWaiting}
          className="bubble-user max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed text-ink whitespace-pre-wrap break-words"
        >
          {turn.userGoal}
        </div>
      </div>

      {showActivityPill && (
        <ActivityTimeline
          status={turn.status}
          spans={turn.spans}
          resetKey={turn.id}
          summary={activitySummary}
          elapsedLabel={elapsedLabel}
          liveElapsedMs={isWaiting ? liveElapsedMs : (turn.durationMs ?? 0)}
          onOpenTraces={onOpenTraces}
        />
      )}

      {answer && (
        <article className="ui-message-enter space-y-2">
          <div>
            <Markdown content={answer.markdown} />
          </div>

          <div className="flex items-center pt-1">
            <CopyButton text={answer.markdown} />
          </div>
        </article>
      )}

      {!turn.isActive && turn.errorMessage && (
        <div className="ui-message-enter flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span className="font-mono">{turn.errorMessage}</span>
        </div>
      )}
    </div>
  );
}

export function ChatThread({
  runState,
  liveElapsedMs,
  onOpenTraces,
}: ChatThreadProps) {
  const activeGoal = runState.request?.userGoal?.trim();
  if (!activeGoal && runState.previousTurns.length === 0) return null;

  const historicalTurns: TurnRenderData[] = runState.previousTurns.map(
    (turn) => ({
      id: turn.id,
      userGoal: turn.userGoal,
      status: turn.status,
      strategy: turn.strategy,
      durationMs: turn.durationMs,
      doneEvent: turn.doneEvent,
      errorMessage: turn.errorMessage,
      spans: turn.spans,
      isActive: false,
    }),
  );

  const activeTurn: TurnRenderData | null = activeGoal
    ? {
        id:
          runState.activeTurnId ??
          `${runState.sessionId ?? "live"}-turn-${runState.activeTurnIndex}`,
        userGoal: activeGoal,
        status: runState.status,
        strategy: runState.strategy,
        durationMs: runState.durationMs,
        doneEvent: runState.doneEvent,
        errorMessage: runState.errorMessage,
        spans: runState.spans,
        isActive: true,
      }
    : null;

  return (
    <div className="space-y-8">
      {historicalTurns.map((turn) => (
        <TurnBlock
          key={turn.id}
          turn={turn}
          liveElapsedMs={0}
          onOpenTraces={() => onOpenTraces(turn.id)}
        />
      ))}

      {activeTurn && (
        <TurnBlock
          key={activeTurn.id}
          turn={activeTurn}
          liveElapsedMs={liveElapsedMs}
          onOpenTraces={() => onOpenTraces(null)}
        />
      )}
    </div>
  );
}
