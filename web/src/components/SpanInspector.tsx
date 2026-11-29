import { useState } from "react";
import { AlertCircle, Check, Copy, PanelRight, Terminal } from "lucide-react";
import type { LogEntryType } from "@orchestrator/shared";
import type { SpanStatus, TraceSpan } from "../types/workbench";
import { formatDuration, formatNumber } from "../utils/format";
import { Badge, Button, CountBadge, Markdown, Panel } from "./ui";
import type { BadgeTone } from "./ui";

const SPAN_STATUS_TONE: Record<SpanStatus, BadgeTone> = {
  pending: "neutral",
  running: "accent",
  completed: "success",
  failed: "alert",
  skipped: "muted",
};

const LOG_TYPE_BADGE: Record<LogEntryType, string> = {
  think: "border-violet-500/35 bg-violet-500/15 text-violet-300",
  tool: "border-cyan-500/35 bg-cyan-500/15 text-cyan-300",
  info: "border-line-strong bg-surface-elevated/80 text-ink-subtle",
  warn: "border-amber-500/35 bg-amber-500/15 text-amber-300",
  error: "border-rose-500/35 bg-rose-500/15 text-rose-300",
  output: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
};

interface SpanInspectorProps {
  span: TraceSpan | null;
}

type InspectorTab = "output" | "input" | "logs" | "raw";

function extractPrimaryText(span: TraceSpan): string | null {
  if (!span.output || typeof span.output !== "object") return null;
  const record = span.output as Record<string, unknown>;
  if (typeof record.summary === "string") return record.summary;
  if (typeof record.answer === "string") return record.answer;
  if (typeof record.reasoning === "string") return record.reasoning;
  return null;
}

export function SpanInspector({ span }: SpanInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>("output");
  const [logFilter, setLogFilter] = useState<LogEntryType | "all">("all");
  const [copied, setCopied] = useState(false);

  if (!span) {
    return (
      <Panel
        as="aside"
        variant="frosted"
        className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center"
      >
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface-elevated text-ink-muted">
          <PanelRight className="h-5 w-5 stroke-[1.75]" />
        </div>
        <p className="text-sm font-medium text-ink-secondary">
          Ninguna etapa seleccionada
        </p>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-muted">
          Selecciona cualquier etapa o subtarea del waterfall para inspeccionar
          su entrada, salida, logs, tokens y JSON crudo.
        </p>
      </Panel>
    );
  }

  const primaryText = extractPrimaryText(span);
  const logEntries = span.logEntries ?? [];
  const logLines =
    logEntries.length > 0
      ? logEntries.length
      : span.logs
        ? span.logs.split("\n").filter(Boolean).length
        : 0;
  const visibleEntries =
    logFilter === "all"
      ? logEntries
      : logEntries.filter((entry) => entry.type === logFilter);
  const availableLogTypes = Array.from(
    new Set(logEntries.map((entry) => entry.type)),
  );

  const getTabCopyContent = (): string => {
    if (tab === "output") {
      return primaryText ?? JSON.stringify(span.output, null, 2);
    }
    if (tab === "input") return JSON.stringify(span.input, null, 2);
    if (tab === "logs") return span.logs ?? "";
    return JSON.stringify(span.raw, null, 2);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(getTabCopyContent());
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      return;
    }
  };

  return (
    <Panel as="aside" className="flex flex-col overflow-hidden">
      <div className="space-y-3 border-b border-line p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-ink">
              {span.title}
            </h2>
            {span.subtitle && (
              <p className="font-mono text-xs text-ink-muted">{span.subtitle}</p>
            )}
          </div>
          <Badge
            shape="pill"
            size="sm"
            tone={SPAN_STATUS_TONE[span.status]}
            className="shrink-0"
          >
            {span.status === "running" && (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-bright" />
            )}
            {span.status === "completed" && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            )}
            {span.status}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {span.group && span.model && (
            <span className="rounded-md border border-line-strong bg-canvas px-2 py-0.5 text-ink-secondary">
              {span.group} / {span.model}
            </span>
          )}
          <span className="rounded-md border border-line bg-canvas px-2 py-0.5 text-ink-muted">
            inicio +{formatDuration(span.offsetMs)}
          </span>
          <span className="rounded-md border border-line bg-canvas px-2 py-0.5 text-ink-secondary">
            duracion {formatDuration(span.durationMs)}
          </span>
        </div>

        {span.usage && (
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-canvas/90 p-3 font-mono text-xs sm:grid-cols-5">
            <div>
              <span className="block text-[11px] text-ink-muted">total</span>
              <span className="text-sm font-semibold text-ink">
                {formatNumber(span.usage.totalTokens)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-ink-muted">in</span>
              <span className="text-sm text-ink-secondary">
                {formatNumber(span.usage.inputTokens)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-ink-muted">out</span>
              <span className="text-sm text-ink-secondary">
                {formatNumber(span.usage.outputTokens)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-ink-muted">cached</span>
              <span className="text-sm text-ink-subtle">
                {formatNumber(span.usage.cachedInputTokens)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-ink-muted">thinking</span>
              <span className="text-sm text-ink-subtle">
                {formatNumber(span.usage.thinkingTokens)}
              </span>
            </div>
          </div>
        )}

        {span.targetFiles && span.targetFiles.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {span.targetFiles.map((file) => (
              <span
                key={file}
                className="rounded bg-surface-elevated/80 px-2 py-0.5 font-mono text-xs text-ink-subtle"
              >
                {file}
              </span>
            ))}
          </div>
        )}

        {span.error && (
          <div className="flex items-start gap-2.5 rounded-lg border border-accent/50 bg-surface-elevated/50 px-3.5 py-2.5 text-xs text-ink">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent-bright" />
            <span className="font-mono break-all text-xs">{span.error}</span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas/70 p-0.5">
          {(
            [
              { id: "output", label: "Salida", count: undefined },
              { id: "input", label: "Entrada", count: undefined },
              { id: "logs", label: "Logs", count: logLines },
              { id: "raw", label: "JSON crudo", count: undefined },
            ] as const
          ).map((item) => (
            <Button
              key={item.id}
              variant="tab"
              size="xs"
              active={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {item.count !== undefined && (
                <CountBadge count={item.count} active={tab === item.id} />
              )}
            </Button>
          ))}
        </div>

        <Button
          variant="secondary"
          size="xs"
          onClick={() => void handleCopy()}
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-accent-bright" />
              Copiado
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copiar
            </>
          )}
        </Button>
      </div>

      <div className="max-h-[580px] min-h-[260px] flex-1 overflow-auto bg-canvas/70 p-5">
        {tab === "output" && (
          <div className="space-y-3">
            {primaryText ? (
              <Markdown content={primaryText} />
            ) : span.output ? (
              <pre className="whitespace-pre-wrap break-words rounded-lg border border-line bg-surface/60 p-4 text-xs leading-relaxed text-ink-secondary">
                {JSON.stringify(span.output, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-ink-muted">
                Esperando salida de esta etapa...
              </p>
            )}
          </div>
        )}

        {tab === "input" && (
          <pre className="whitespace-pre-wrap break-words rounded-lg border border-line bg-surface/60 p-4 text-xs leading-relaxed text-ink-secondary">
            {JSON.stringify(span.input, null, 2)}
          </pre>
        )}

        {tab === "logs" &&
          (logEntries.length > 0 ? (
            <div className="space-y-3">
              {availableLogTypes.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="pill"
                    size="xs"
                    active={logFilter === "all"}
                    onClick={() => setLogFilter("all")}
                  >
                    all
                    <CountBadge
                      count={logEntries.length}
                      onAccent={logFilter === "all"}
                    />
                  </Button>
                  {availableLogTypes.map((type) => {
                    const count = logEntries.filter(
                      (entry) => entry.type === type,
                    ).length;
                    return (
                      <Button
                        key={type}
                        variant="pill"
                        size="xs"
                        active={logFilter === type}
                        onClick={() => setLogFilter(type)}
                      >
                        {type}
                        <CountBadge
                          count={count}
                          onAccent={logFilter === type}
                        />
                      </Button>
                    );
                  })}
                </div>
              )}

              <div className="space-y-1.5 rounded-lg border border-line bg-canvas p-3 font-mono text-xs">
                {visibleEntries.map((entry, index) => (
                  <div
                    key={`${entry.timestamp ?? index}-${index}`}
                    className="flex items-baseline gap-2 leading-relaxed"
                  >
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase leading-none tracking-wider ${LOG_TYPE_BADGE[entry.type]}`}
                    >
                      [{entry.type}]
                    </span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-ink-secondary">
                      {entry.text}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : span.logs ? (
            <pre className="whitespace-pre-wrap break-words rounded-lg border border-line bg-canvas p-4 text-xs leading-relaxed text-ink-secondary">
              {span.logs}
            </pre>
          ) : (
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <Terminal className="h-3.5 w-3.5" />
              Sin chunks de progreso (task:progress) para esta etapa.
            </div>
          ))}

        {tab === "raw" && (
          <pre className="whitespace-pre-wrap break-words rounded-lg border border-line bg-surface/60 p-4 text-xs leading-relaxed text-ink-secondary">
            {JSON.stringify(span.raw, null, 2)}
          </pre>
        )}
      </div>
    </Panel>
  );
}
