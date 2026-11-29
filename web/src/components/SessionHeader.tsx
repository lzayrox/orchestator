import { Clock, Coins, FolderGit2, GitBranch } from "lucide-react";
import type { RunState } from "../types/workbench";
import { formatDuration, formatNumber } from "../utils/format";
import { Badge, type BadgeTone } from "./ui";

interface SessionHeaderProps {
  runState: RunState;
  liveElapsedMs: number;
  repoPath: string;
}

const STATUS_TONE: Record<RunState["status"], BadgeTone> = {
  idle: "neutral",
  running: "accent",
  awaiting_approval: "accent",
  completed: "success",
  failed: "alert",
  aborted: "muted",
};

export function SessionHeader({
  runState,
  liveElapsedMs,
  repoPath,
}: SessionHeaderProps) {
  const shownDuration =
    runState.status === "running" ? liveElapsedMs : runState.durationMs;
  const usage = runState.totalUsage;
  const title = runState.request?.userGoal?.trim() || "Nueva ejecucion";
  const activeRepo = runState.request?.repoPath || repoPath;
  const usageTitle = usage
    ? `in ${formatNumber(usage.inputTokens)} · out ${formatNumber(usage.outputTokens)}${
        usage.cachedInputTokens !== undefined
          ? ` · cache ${formatNumber(usage.cachedInputTokens)}`
          : ""
      }${
        usage.thinkingTokens !== undefined
          ? ` · think ${formatNumber(usage.thinkingTokens)}`
          : ""
      }`
    : undefined;

  return (
    <header className="flex h-13 shrink-0 items-center justify-between gap-4 border-b border-line bg-surface/60 px-5 backdrop-blur">
      <div className="flex min-w-0 items-center gap-3">
        <h1 className="truncate text-sm font-semibold tracking-tight text-ink">
          {title}
        </h1>
        {activeRepo && (
          <span
            title={activeRepo}
            className="hidden max-w-[280px] items-center gap-1.5 truncate rounded-md border border-line bg-canvas/80 px-2 py-0.5 font-mono text-[11px] text-ink-muted xl:inline-flex"
          >
            <FolderGit2 className="h-3 w-3 shrink-0 text-ink-faint" />
            <span className="truncate">{activeRepo}</span>
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <Badge shape="pill" size="sm" tone={STATUS_TONE[runState.status]}>
          {runState.status === "running" && (
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-bright" />
          )}
          {runState.status === "completed" && (
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          )}
          {runState.status}
        </Badge>

        {runState.strategy && (
          <div className="hidden items-center gap-1.5 text-xs text-ink-subtle sm:flex">
            <GitBranch className="h-3.5 w-3.5 text-ink-faint" />
            <span className="font-mono">{runState.strategy}</span>
          </div>
        )}

        <div className="flex items-center gap-1.5 font-mono text-xs text-ink-secondary">
          <Clock className="h-3.5 w-3.5 text-ink-faint" />
          <span>{formatDuration(shownDuration)}</span>
        </div>

        <div
          title={usageTitle}
          className="flex items-center gap-1.5 font-mono text-xs text-ink-secondary"
        >
          <Coins className="h-3.5 w-3.5 text-ink-faint" />
          <span>{usage ? formatNumber(usage.totalTokens) : "--"}</span>
        </div>
      </div>
    </header>
  );
}
