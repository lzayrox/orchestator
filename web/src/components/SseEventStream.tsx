import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import type { OrchestrateEventName } from "@orchestrator/shared";
import type { LoggedEvent } from "../types/workbench";
import { Badge, Button, Checkbox, CountBadge, Panel } from "./ui";
import type { BadgeTone } from "./ui";

interface SseEventStreamProps {
  events: LoggedEvent[];
}

const EVENT_BADGE_TONE: Record<OrchestrateEventName, BadgeTone> = {
  session: "muted",
  route: "soft",
  plan: "accent",
  "task:start": "accent",
  "task:progress": "muted",
  "task:complete": "bright",
  "task:skipped": "strong",
  done: "bright",
  error: "alert",
  ping: "neutral",
};

function summarizeEvent(entry: LoggedEvent): string {
  switch (entry.event) {
    case "session":
      return entry.data.sessionId;
    case "route":
      return `${entry.data.strategy} (${entry.data.category}) · ${entry.data.group}/${entry.data.model} · ${entry.data.durationMs}ms${
        entry.data.usage ? ` · ${entry.data.usage.totalTokens} tok` : ""
      }`;
    case "plan":
      return `${entry.data.subtasks.length} subtareas (${entry.data.source}) · ${entry.data.group}/${entry.data.model} · ${entry.data.durationMs}ms${
        entry.data.usage ? ` · ${entry.data.usage.totalTokens} tok` : ""
      }`;
    case "task:start":
      return `${entry.data.taskId} · ${entry.data.group}/${entry.data.model} · ${entry.data.title}`;
    case "task:progress":
      return `${entry.data.taskId} · [${entry.data.entry.type.toUpperCase()}]: ${entry.data.entry.text.slice(0, 120)}`;
    case "task:complete":
      return `${entry.data.taskId} · ${entry.data.result.success ? "OK" : "FAIL"} · ${entry.data.result.group}/${entry.data.result.model} · ${entry.data.result.durationMs}ms${
        entry.data.result.usage
          ? ` · ${entry.data.result.usage.totalTokens} tok`
          : ""
      }`;
    case "task:skipped":
      return `${entry.data.taskId} · skipped (${entry.data.failedDependencies.join(", ")})`;
    case "done":
      return `${entry.data.strategy} · ${entry.data.success ? "SUCCESS" : "FAILED"} · ${entry.data.durationMs}ms${
        entry.data.usage ? ` · ${entry.data.usage.totalTokens} tok` : ""
      }`;
    case "error":
      return entry.data.message;
    case "ping":
      return "heartbeat";
  }
}

export function SseEventStream({ events }: SseEventStreamProps) {
  const [filter, setFilter] = useState<OrchestrateEventName | "all">("all");
  const [hidePings, setHidePings] = useState(true);
  const [expandedSeqs, setExpandedSeqs] = useState<Set<number>>(
    () => new Set(),
  );
  const [copiedSeq, setCopiedSeq] = useState<number | null>(null);

  const counts = useMemo(() => {
    const map = new Map<OrchestrateEventName, number>();
    for (const entry of events) {
      map.set(entry.event, (map.get(entry.event) ?? 0) + 1);
    }
    return map;
  }, [events]);

  const filtered = useMemo(
    () =>
      events.filter((entry) => {
        if (filter !== "all") return entry.event === filter;
        if (hidePings && entry.event === "ping") return false;
        return true;
      }),
    [events, filter, hidePings],
  );

  const toggleExpand = (seq: number) => {
    setExpandedSeqs((prev) => {
      const next = new Set(prev);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  };

  const copyPayload = async (entry: LoggedEvent) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(entry.data, null, 2));
      setCopiedSeq(entry.seq);
      setTimeout(() => setCopiedSeq(null), 1500);
    } catch {
      return;
    }
  };

  return (
    <Panel as="section" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="tab"
            size="xs"
            active={filter === "all"}
            onClick={() => setFilter("all")}
          >
            Todos
            <CountBadge count={events.length} active={filter === "all"} />
          </Button>

          {[...counts.entries()].map(([name, count]) => (
            <Button
              key={name}
              variant="pill"
              size="xs"
              active={filter === name}
              onClick={() => setFilter(name)}
              className="font-mono"
            >
              {name}
              <CountBadge count={count} onAccent={filter === name} />
            </Button>
          ))}
        </div>

        <Checkbox
          checked={hidePings}
          onCheckedChange={setHidePings}
          label="Ocultar pings"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="px-6 py-16 text-center text-sm text-ink-muted">
          Ejecuta una solicitud arriba para inspeccionar el stream SSE en tiempo
          real.
        </div>
      ) : (
        <div className="max-h-[600px] divide-y divide-line/70 overflow-y-auto">
          {filtered.map((entry) => {
            const expanded = expandedSeqs.has(entry.seq);
            return (
              <div key={entry.seq} className="bg-canvas/40">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => toggleExpand(entry.seq)}
                  className="flex w-full items-center gap-3.5 px-5 py-2.5 text-left transition hover:bg-surface/70"
                >
                  {expanded ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />
                  )}

                  <span className="w-20 shrink-0 font-mono text-sm text-ink-faint">
                    +{(entry.elapsedMs / 1000).toFixed(2)}s
                  </span>

                  <Badge
                    mono
                    tone={EVENT_BADGE_TONE[entry.event]}
                    className="w-32 shrink-0 justify-center"
                  >
                    {entry.event}
                  </Badge>

                  <span className="min-w-0 flex-1 truncate font-mono text-sm text-ink-subtle">
                    {summarizeEvent(entry)}
                  </span>
                </button>

                {expanded && (
                  <div className="border-t border-line/70 bg-canvas px-5 py-4">
                    <div className="mb-2.5 flex justify-end">
                      <Button
                        variant="surface"
                        size="xs"
                        onClick={() => void copyPayload(entry)}
                      >
                        {copiedSeq === entry.seq ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-accent-bright" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copiar JSON
                          </>
                        )}
                      </Button>
                    </div>
                    <pre className="max-h-96 overflow-auto rounded-lg border border-line bg-surface/60 p-4 text-sm leading-relaxed text-ink-secondary">
                      {JSON.stringify(entry.data, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
