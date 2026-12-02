import type { CSSProperties } from "react";
import { Layers, PanelRight, Radio } from "lucide-react";
import type { LoggedEvent } from "@/types/orchestrate";
import type { TraceSpan } from "@/types/trace";
import { cn } from "@/utils/cn";
import { SpanInspector } from "./SpanInspector";
import { SseEventStream } from "./SseEventStream";
import { TraceWaterfall } from "./TraceWaterfall";
import { Button, CountBadge } from "./ui";

export type DebugDrawerTab = "waterfall" | "events";

interface RightDebugDrawerProps {
  open: boolean;
  activeTab: DebugDrawerTab;
  onToggleOpen: () => void;
  onSelectTab: (tab: DebugDrawerTab) => void;
  spans: TraceSpan[];
  selectedSpan: TraceSpan | null;
  onSelectSpan: (id: string) => void;
  totalDurationMs: number;
  liveElapsedMs: number;
  isRunning: boolean;
  events: LoggedEvent[];
}

export function RightDebugDrawer({
  open,
  activeTab,
  onToggleOpen,
  onSelectTab,
  spans,
  selectedSpan,
  onSelectSpan,
  totalDurationMs,
  liveElapsedMs,
  isRunning,
  events,
}: RightDebugDrawerProps) {
  const handleRailTabClick = (tab: DebugDrawerTab) => {
    if (open && activeTab === tab) {
      onToggleOpen();
      return;
    }
    onSelectTab(tab);
    if (!open) {
      onToggleOpen();
    }
  };

  return (
    <div className="flex h-full shrink-0">
      <aside
        data-open={open}
        aria-hidden={!open}
        style={{ "--drawer-width": "min(56vw, 880px)" } as CSSProperties}
        className="ui-drawer-x h-full shrink-0 border-l border-line bg-surface/35"
      >
        <div
          style={{ width: "min(56vw, 880px)" }}
          className="flex h-full flex-col overflow-hidden"
        >
          <div className="flex h-13 shrink-0 items-center justify-between border-b border-line bg-surface/60 px-4">
            <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas/70 p-0.5">
              <Button
                variant="tab"
                size="xs"
                active={activeTab === "waterfall"}
                onClick={() => onSelectTab("waterfall")}
              >
                <Layers
                  className={cn(
                    "h-3.5 w-3.5",
                    activeTab === "waterfall" && "text-accent-soft",
                  )}
                />
                Waterfall & Inspector
                <CountBadge
                  count={spans.length}
                  active={activeTab === "waterfall"}
                />
              </Button>

              <Button
                variant="tab"
                size="xs"
                active={activeTab === "events"}
                onClick={() => onSelectTab("events")}
              >
                <Radio
                  className={cn(
                    "h-3.5 w-3.5",
                    activeTab === "events" && "text-accent-soft",
                  )}
                />
                SSE Events
                <CountBadge
                  count={events.length}
                  active={activeTab === "events"}
                />
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {activeTab === "waterfall" ? (
              <div className="space-y-4">
                <TraceWaterfall
                  spans={spans}
                  selectedSpanId={selectedSpan?.id ?? null}
                  onSelectSpan={onSelectSpan}
                  totalDurationMs={totalDurationMs}
                  liveElapsedMs={liveElapsedMs}
                  isRunning={isRunning}
                />
                <SpanInspector span={selectedSpan} />
              </div>
            ) : (
              <SseEventStream events={events} />
            )}
          </div>
        </div>
      </aside>

      <nav className="flex h-full w-13 shrink-0 flex-col items-center gap-2 border-l border-line bg-canvas py-3">
        <button
          type="button"
          onClick={onToggleOpen}
          title={open ? "Hide debug panel" : "Show debug panel"}
          aria-label={
            open ? "Hide debug panel" : "Show debug panel"
          }
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
            open
              ? "bg-surface-elevated text-ink"
              : "text-ink-muted hover:bg-surface-elevated/60 hover:text-ink",
          )}
        >
          <PanelRight className="h-4 w-4" />
        </button>

        <div className="my-1 w-5 border-t border-line" />

        <button
          type="button"
          onClick={() => handleRailTabClick("waterfall")}
          title="Waterfall & Inspector"
          aria-label="Waterfall & Inspector"
          className={cn(
            "relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
            open && activeTab === "waterfall"
              ? "bg-surface-elevated text-accent-soft"
              : "text-ink-muted hover:bg-surface-elevated/60 hover:text-ink",
          )}
        >
          <Layers className="h-4 w-4" />
          {spans.length > 0 && (
            <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent-soft" />
          )}
        </button>

        <button
          type="button"
          onClick={() => handleRailTabClick("events")}
          title="SSE Events"
          aria-label="SSE Events"
          className={cn(
            "relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
            open && activeTab === "events"
              ? "bg-surface-elevated text-accent-soft"
              : "text-ink-muted hover:bg-surface-elevated/60 hover:text-ink",
          )}
        >
          <Radio className="h-4 w-4" />
        </button>
      </nav>
    </div>
  );
}
