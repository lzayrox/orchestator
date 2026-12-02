import { useEffect, useState } from "react";
import {
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Layers,
  SkipForward,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import type { LogEntryType, ProgressLogEntry } from "@orchestrator/shared";
import type { RunStatus } from "@/types/run";
import type { SpanStatus, TraceSpan } from "@/types/trace";
import { cn } from "@/utils/cn";
import { formatDuration } from "@/utils/format";
import { GradientSpinner } from "./ui";

interface ActivityTimelineProps {
  status: RunStatus;
  spans: TraceSpan[];
  resetKey: string | null;
  summary: string;
  elapsedLabel: string;
  liveElapsedMs: number;
  onOpenTraces: () => void;
}

const LOG_ACCENT: Record<LogEntryType, string> = {
  think: "text-violet-300/90",
  tool: "text-cyan-300/90",
  info: "text-ink-muted",
  warn: "text-amber-300/90",
  error: "text-rose-300",
  output: "text-emerald-300/90",
};

function SpanStatusDot({ status }: { status: SpanStatus }) {
  switch (status) {
    case "running":
      return <GradientSpinner className="h-3.5 w-3.5 text-ink-muted" />;
    case "completed":
      return (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
      );
    case "failed":
      return <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />;
    case "skipped":
      return <SkipForward className="h-3.5 w-3.5 shrink-0 text-ink-faint" />;
    case "pending":
      return (
        <CircleDashed className="h-3.5 w-3.5 shrink-0 text-ink-placeholder" />
      );
  }
}

function LogEntryIcon({ type }: { type: LogEntryType }) {
  if (type === "think") {
    return <Brain className="mt-0.5 h-3 w-3 shrink-0 text-violet-400" />;
  }
  if (type === "tool") {
    return <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-cyan-400" />;
  }
  return <Terminal className="mt-0.5 h-3 w-3 shrink-0 text-ink-faint" />;
}

function formatEntryText(entry: ProgressLogEntry): string {
  const singleLine = entry.text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= 160) return singleLine;
  return `${singleLine.slice(0, 160)}...`;
}

function getRecentEntries(span: TraceSpan, limit: number): ProgressLogEntry[] {
  const entries = span.logEntries ?? [];
  if (entries.length <= limit) return entries;
  return entries.slice(entries.length - limit);
}

export function ActivityTimeline({
  status,
  spans,
  resetKey,
  summary,
  elapsedLabel,
  liveElapsedMs,
  onOpenTraces,
}: ActivityTimelineProps) {
  const isWaiting = status === "running";
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  useEffect(() => {
    setUserExpanded(null);
  }, [resetKey]);

  const expanded = userExpanded ?? isWaiting;
  const visibleSpans = spans.filter((s) => s.status !== "pending");
  const pendingCount = spans.length - visibleSpans.length;

  return (
    <div className="ui-message-enter overflow-hidden rounded-xl border border-line bg-surface/75 transition-colors">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2">
        <button
          type="button"
          onClick={() => setUserExpanded((prev) => !(prev ?? isWaiting))}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs text-ink-secondary transition-colors hover:text-ink"
        >
          {isWaiting ? (
            <GradientSpinner className="h-3.5 w-3.5 text-ink-muted" />
          ) : (
            <Layers className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
          )}

          <span className="truncate font-medium">{summary}</span>

          <span className="shrink-0 font-mono text-[11px] text-ink-faint">
            · {elapsedLabel}
          </span>

          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenTraces}
          className="group inline-flex shrink-0 items-center gap-0.5 rounded-md px-2 py-0.5 text-[11px] text-ink-muted transition-colors hover:bg-surface-elevated hover:text-accent-bright"
        >
          <span>View traces</span>
          <ChevronRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>

      <div
        className="ui-collapse-y"
        data-open={expanded && visibleSpans.length > 0}
      >
        <div>
          <div className="space-y-2.5 border-t border-line/80 bg-canvas/55 px-3.5 py-3">
            {visibleSpans.map((span) => {
              const isSpanRunning = span.status === "running";
              const spanDuration = isSpanRunning
                ? Math.max(0, liveElapsedMs - span.offsetMs)
                : span.durationMs;
              const recentEntries = getRecentEntries(
                span,
                isSpanRunning ? 4 : 1,
              );

              return (
                <div key={span.id} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <SpanStatusDot status={span.status} />
                      <span
                        className={cn(
                          "truncate",
                          isSpanRunning
                            ? "font-medium text-ink"
                            : "text-ink-secondary",
                        )}
                      >
                        {span.title}
                      </span>
                      {span.model && (
                        <span className="hidden shrink-0 rounded bg-surface-elevated/80 px-1.5 py-0.5 font-mono text-[10px] text-ink-muted sm:inline">
                          {span.model}
                        </span>
                      )}
                    </div>

                    <span className="shrink-0 font-mono text-[11px] text-ink-faint">
                      {formatDuration(spanDuration)}
                    </span>
                  </div>

                  {recentEntries.length > 0 && (
                    <div className="ml-1.5 space-y-1 border-l border-line pl-3.5">
                      {recentEntries.map((entry, idx) => (
                        <div
                          key={`${span.id}-${idx}`}
                          className="flex items-start gap-1.5 font-mono text-[11px] leading-relaxed"
                        >
                          <LogEntryIcon type={entry.type} />
                          <span
                            className={cn(
                              "min-w-0 flex-1 break-words",
                              LOG_ACCENT[entry.type],
                            )}
                          >
                            {formatEntryText(entry)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {pendingCount > 0 && (
              <div className="flex items-center gap-2 pt-0.5 text-[11px] text-ink-faint">
                <CircleDashed className="h-3 w-3 shrink-0" />
                <span>
                  {pendingCount}{" "}
                  {pendingCount === 1
                    ? "subtask queued"
                    : "subtasks queued"}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
