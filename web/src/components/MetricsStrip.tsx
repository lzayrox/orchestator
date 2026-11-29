import { Clock, Coins, Cpu, GitBranch } from "lucide-react";
import type { RunState } from "../types/workbench";
import { formatDuration, formatNumber } from "../utils/format";
import { Badge, Panel } from "./ui";
import type { BadgeTone } from "./ui";

interface MetricsStripProps {
  runState: RunState;
  liveElapsedMs: number;
}

const STATUS_TONE: Record<RunState["status"], BadgeTone> = {
  idle: "neutral",
  running: "accent",
  awaiting_approval: "accent",
  completed: "success",
  failed: "alert",
  aborted: "muted",
};

const METRIC_CARD_CLASS =
  "group flex flex-col justify-between p-4 transition-colors hover:border-line-strong";

const METRIC_HEADER_CLASS =
  "flex items-center justify-between text-xs font-medium text-ink-subtle";

const METRIC_ICON_CLASS =
  "h-3.5 w-3.5 stroke-[1.75] text-ink-faint transition-colors group-hover:text-ink-muted";

export function MetricsStrip({ runState, liveElapsedMs }: MetricsStripProps) {
  const shownDuration =
    runState.status === "running" ? liveElapsedMs : runState.durationMs;
  const usage = runState.totalUsage;

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Panel variant="card" className={METRIC_CARD_CLASS}>
        <div className={METRIC_HEADER_CLASS}>
          <span>Estado</span>
          <Cpu className={METRIC_ICON_CLASS} />
        </div>
        <div className="my-2.5 flex items-center">
          <Badge shape="pill" size="sm" tone={STATUS_TONE[runState.status]}>
            {runState.status === "running" && (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-bright" />
            )}
            {runState.status === "completed" && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            )}
            {runState.status}
          </Badge>
        </div>
        <p
          title={runState.sessionId ?? undefined}
          className={`truncate text-xs text-ink-muted ${
            runState.sessionId ? "select-all font-mono" : ""
          }`}
        >
          {runState.sessionId ?? "Sin sesion activa"}
        </p>
      </Panel>

      <Panel variant="card" className={METRIC_CARD_CLASS}>
        <div className={METRIC_HEADER_CLASS}>
          <span>Estrategia</span>
          <GitBranch className={METRIC_ICON_CLASS} />
        </div>
        <p className="my-2.5 text-xl font-medium tracking-tight text-ink">
          {runState.strategy ?? "--"}
        </p>
        <p className="truncate text-xs text-ink-muted">
          {runState.routeEvent ? (
            <>
              Router:{" "}
              <span className="font-mono text-ink-subtle">
                {runState.routeEvent.group} / {runState.routeEvent.model}
              </span>
            </>
          ) : (
            "Esperando clasificacion"
          )}
        </p>
      </Panel>

      <Panel variant="card" className={METRIC_CARD_CLASS}>
        <div className={METRIC_HEADER_CLASS}>
          <span>Tiempo</span>
          <Clock className={METRIC_ICON_CLASS} />
        </div>
        <p className="my-2.5 font-mono text-xl font-medium tracking-tight text-ink">
          {formatDuration(shownDuration)}
        </p>
        <p
          className={`truncate text-xs text-ink-muted ${
            runState.routeEvent ? "font-mono" : ""
          }`}
        >
          {runState.routeEvent
            ? `route ${formatDuration(runState.routeEvent.durationMs)}${
                runState.planEvent
                  ? ` · plan ${formatDuration(runState.planEvent.durationMs)}`
                  : ""
              }`
            : `${runState.events.length} eventos SSE`}
        </p>
      </Panel>

      <Panel variant="card" className={METRIC_CARD_CLASS}>
        <div className={METRIC_HEADER_CLASS}>
          <span>Tokens</span>
          <Coins className={METRIC_ICON_CLASS} />
        </div>
        <p className="my-2.5 font-mono text-xl font-medium tracking-tight text-ink">
          {usage ? formatNumber(usage.totalTokens) : "--"}
        </p>
        <p
          className={`truncate text-xs text-ink-muted ${
            usage ? "font-mono" : ""
          }`}
        >
          {usage
            ? `in ${formatNumber(usage.inputTokens)} · out ${formatNumber(usage.outputTokens)}${
                usage.cachedInputTokens !== undefined
                  ? ` · cache ${formatNumber(usage.cachedInputTokens)}`
                  : ""
              }${
                usage.thinkingTokens !== undefined
                  ? ` · think ${formatNumber(usage.thinkingTokens)}`
                  : ""
              }`
            : "Sin metricas aun"}
        </p>
      </Panel>
    </div>
  );
}
