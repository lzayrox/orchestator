import { useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Layers,
  SkipForward,
  XCircle,
} from "lucide-react";
import type { SpanKind, SpanStatus, TraceSpan } from "@/types/trace";
import { formatDuration, formatTokensCompact } from "@/utils/format";
import { flattenVisibleTree, getChildCountMap } from "@/utils/spans";
import { Badge, GradientSpinner, Panel } from "./ui";
import type { BadgeTone } from "./ui";

interface TraceWaterfallProps {
  spans: TraceSpan[];
  selectedSpanId: string | null;
  onSelectSpan: (id: string) => void;
  totalDurationMs: number;
  liveElapsedMs: number;
  isRunning: boolean;
}

const KIND_TONE: Record<SpanKind, BadgeTone> = {
  primary: "muted",
  route: "soft",
  plan: "accent",
  "direct-answer": "bright",
  subtask: "strong",
  verify: "warning",
  repair: "alert",
  synthesis: "success",
};

const KIND_LABEL: Record<SpanKind, string> = {
  primary: "run",
  route: "route",
  plan: "plan",
  "direct-answer": "direct-answer",
  subtask: "subtask",
  verify: "verify",
  repair: "repair",
  synthesis: "synth",
};

const BAR_COLOR: Record<SpanStatus, string> = {
  pending: "bg-surface-elevated/80",
  running:
    "bg-gradient-to-r from-indigo-500 to-violet-400 shadow-[0_0_10px_oklch(62%_0.22_265/0.55)] bar-streaming",
  completed:
    "bg-gradient-to-r from-indigo-500 to-violet-400 shadow-[0_0_10px_oklch(62%_0.22_265/0.45)]",
  failed: "bg-rose-500/90 shadow-[0_0_8px_oklch(62%_0.22_15/0.45)]",
  skipped: "bg-surface-elevated/90",
};

const KIND_BAR_COMPLETED: Record<SpanKind, string> = {
  primary:
    "bg-gradient-to-r from-slate-400 to-indigo-400 shadow-[0_0_8px_oklch(62%_0.14_255/0.35)]",
  route:
    "bg-gradient-to-r from-indigo-500 to-sky-400 shadow-[0_0_10px_oklch(65%_0.20_255/0.45)]",
  plan:
    "bg-gradient-to-r from-violet-500 to-fuchsia-400 shadow-[0_0_10px_oklch(65%_0.22_295/0.45)]",
  "direct-answer":
    "bg-gradient-to-r from-indigo-500 to-violet-400 shadow-[0_0_10px_oklch(62%_0.22_265/0.5)]",
  subtask:
    "bg-gradient-to-r from-cyan-500 to-indigo-400 shadow-[0_0_10px_oklch(68%_0.18_225/0.45)]",
  verify:
    "bg-gradient-to-r from-amber-400 to-emerald-400 shadow-[0_0_10px_oklch(75%_0.18_85/0.45)]",
  repair:
    "bg-gradient-to-r from-amber-500 to-rose-400 shadow-[0_0_10px_oklch(70%_0.20_35/0.45)]",
  synthesis:
    "bg-gradient-to-r from-emerald-400 to-cyan-400 shadow-[0_0_10px_oklch(72%_0.18_165/0.45)]",
};

function StatusIcon({ status }: { status: SpanStatus }) {
  switch (status) {
    case "running":
      return <GradientSpinner className="h-4 w-4 text-ink-muted" />;
    case "completed":
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />;
    case "failed":
      return <XCircle className="h-4 w-4 shrink-0 text-rose-400" />;
    case "skipped":
      return <SkipForward className="h-4 w-4 shrink-0 text-ink-faint" />;
    case "pending":
      return <CircleDashed className="h-4 w-4 shrink-0 text-ink-placeholder" />;
  }
}

export function TraceWaterfall({
  spans,
  selectedSpanId,
  onSelectSpan,
  totalDurationMs,
  liveElapsedMs,
  isRunning,
}: TraceWaterfallProps) {
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const childCounts = useMemo(() => getChildCountMap(spans), [spans]);
  const visibleSpans = useMemo(
    () => flattenVisibleTree(spans, collapsedIds),
    [spans, collapsedIds],
  );

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const maxSpanEnd = spans.reduce((max, s) => {
    const dur =
      s.status === "running"
        ? Math.max(0, liveElapsedMs - s.offsetMs)
        : (s.durationMs ?? 0);
    return Math.max(max, s.offsetMs + dur);
  }, 0);

  const timelineMs = Math.max(
    isRunning ? liveElapsedMs : totalDurationMs,
    maxSpanEnd,
    100,
  );

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  if (spans.length === 0) {
    return (
      <Panel
        variant="frosted"
        className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center"
      >
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface-elevated text-ink-muted">
          <Layers className="h-5 w-5 stroke-[1.75]" />
        </div>
        <p className="text-sm font-medium text-ink-secondary">
          No active run
        </p>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-muted">
          Run a task to visualize the execution tree (route, plan, subtasks,
          verify, and repair) with timings and token usage.
        </p>
      </Panel>
    );
  }

  return (
    <Panel as="section" className="overflow-hidden">
      <div className="grid grid-cols-[minmax(280px,1fr)_minmax(240px,1.15fr)] items-center gap-5 border-b border-line bg-surface/80 px-5 py-3 text-xs font-medium text-ink-muted">
        <span>Stage / Model / Tokens</span>
        <div className="relative h-4 font-mono text-xs text-ink-faint">
          {ticks.map((ratio) => (
            <span
              key={ratio}
              style={{ left: `${ratio * 100}%` }}
              className={`absolute top-0 ${
                ratio === 0
                  ? "translate-x-0"
                  : ratio === 1
                    ? "-translate-x-full"
                    : "-translate-x-1/2"
              }`}
            >
              {formatDuration(Math.round(timelineMs * ratio))}
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-1 p-1.5">
        {visibleSpans.map((span) => {
          const isSelected = span.id === selectedSpanId;
          const depth = span.depth ?? 0;
          const childCount = childCounts.get(span.id) ?? 0;
          const isCollapsed = collapsedIds.has(span.id);
          const activeDuration =
            span.status === "running"
              ? Math.max(0, liveElapsedMs - span.offsetMs)
              : (span.durationMs ?? 0);
          const leftPct = Math.min(
            98,
            Math.max(0, (span.offsetMs / timelineMs) * 100),
          );
          const widthPct =
            span.status === "pending"
              ? 0
              : Math.min(
                  100 - leftPct,
                  Math.max(1.5, (activeDuration / timelineMs) * 100),
                );
          const barClass =
            span.status === "completed"
              ? KIND_BAR_COMPLETED[span.kind]
              : BAR_COLOR[span.status];
          const durationLabel =
            span.status === "pending"
              ? "pending"
              : span.status === "skipped"
                ? "skipped"
                : formatDuration(activeDuration);

          return (
            <div
              key={span.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectSpan(span.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectSpan(span.id);
                }
              }}
              className={`grid w-full cursor-pointer grid-cols-[minmax(280px,1fr)_minmax(240px,1.15fr)] items-center gap-5 rounded-lg px-4 py-3 text-left outline-none transition ${
                isSelected
                  ? "bg-surface-elevated/80 ring-1 ring-inset ring-accent/45"
                  : "hover:bg-surface/80"
              }`}
            >
              <div
                className="min-w-0 space-y-1.5"
                style={{ paddingLeft: `${depth * 18}px` }}
              >
                <div className="flex items-center gap-2">
                  {childCount > 0 ? (
                    <button
                      type="button"
                      aria-label={isCollapsed ? "Expand node" : "Collapse node"}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapse(span.id);
                      }}
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-elevated hover:text-ink"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  ) : (
                    <span className="h-4 w-4 shrink-0" />
                  )}
                  <StatusIcon status={span.status} />
                  <Badge
                    mono
                    tone={KIND_TONE[span.kind]}
                    className="shrink-0 uppercase"
                  >
                    {KIND_LABEL[span.kind]}
                  </Badge>
                  <span className="truncate text-sm font-medium text-ink">
                    {span.title}
                  </span>
                  {childCount > 0 && isCollapsed && (
                    <span className="shrink-0 rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                      +{childCount}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-12">
                  {span.group && span.model && (
                    <span className="inline-flex items-center gap-1 rounded bg-surface-elevated/90 px-2 py-0.5 font-mono text-xs text-ink-subtle">
                      <span className="text-ink-muted">{span.group}</span>
                      <span>/</span>
                      <span>{span.model}</span>
                    </span>
                  )}

                  {span.usage && (
                    <span className="rounded bg-canvas/90 px-2 py-0.5 font-mono text-xs text-ink-secondary ring-1 ring-line">
                      {formatTokensCompact(span.usage.totalTokens)} tok
                    </span>
                  )}

                  {span.dependsOn && span.dependsOn.length > 0 && (
                    <span className="truncate font-mono text-xs text-ink-muted">
                      deps: {span.dependsOn.join(", ")}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-canvas ring-1 ring-line">
                  {ticks.slice(1, -1).map((ratio) => (
                    <span
                      key={ratio}
                      style={{ left: `${ratio * 100}%` }}
                      className="pointer-events-none absolute inset-y-0 w-px bg-white/[0.05]"
                    />
                  ))}

                  {widthPct > 0 && (
                    <div
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                      }}
                      className={`absolute inset-y-0 min-w-[4px] rounded-full transition-all duration-150 ${barClass}`}
                    />
                  )}
                </div>

                <div className="flex items-center justify-between font-mono text-[11px] text-ink-faint">
                  <span>
                    start{" "}
                    <span className="text-ink-muted">
                      +{formatDuration(span.offsetMs)}
                    </span>
                  </span>
                  <span className="font-medium text-ink-secondary">
                    {durationLabel}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
