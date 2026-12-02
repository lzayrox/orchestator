import { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitPullRequest,
  Loader2,
  X,
} from "lucide-react";
import type { SessionDiff } from "@orchestrator/shared";
import { cn } from "@/utils/cn";
import { Badge, Panel } from "./ui";

interface ApprovalBannerProps {
  diff: SessionDiff | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  onApprove: () => void;
  onReject: () => void;
}

type DiffLineKind = "add" | "del" | "hunk" | "meta" | "context";

interface ParsedDiffLine {
  kind: DiffLineKind;
  text: string;
}

interface ParsedFileDiff {
  path: string;
  additions: number;
  deletions: number;
  lines: ParsedDiffLine[];
}

function classifyDiffLine(line: string): DiffLineKind {
  if (line.startsWith("@@")) return "hunk";
  if (
    line.startsWith("diff --git ") ||
    line.startsWith("index ") ||
    line.startsWith("--- ") ||
    line.startsWith("+++ ") ||
    line.startsWith("new file mode") ||
    line.startsWith("deleted file mode")
  ) {
    return "meta";
  }
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "context";
}

function parseUnifiedDiff(rawDiff: string): ParsedFileDiff[] {
  if (!rawDiff.trim()) return [];

  const rawLines = rawDiff.split("\n");
  const files: ParsedFileDiff[] = [];
  let current: ParsedFileDiff | null = null;

  const pushCurrent = () => {
    if (current) {
      files.push(current);
      current = null;
    }
  };

  for (const line of rawLines) {
    if (line.startsWith("diff --git ")) {
      pushCurrent();
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      const path = match?.[2] ?? line.replace("diff --git ", "").trim();
      current = { path, additions: 0, deletions: 0, lines: [] };
      continue;
    }

    if (!current && line.startsWith("+++ ")) {
      const path = line.replace(/^\+\+\+\s+(?:b\/)?/, "").trim();
      current = { path: path || "changes", additions: 0, deletions: 0, lines: [] };
      continue;
    }

    if (!current) {
      if (!line.trim()) continue;
      current = { path: "changes", additions: 0, deletions: 0, lines: [] };
    }

    const kind = classifyDiffLine(line);
    if (kind === "meta") {
      if (line.startsWith("+++ b/")) {
        current.path = line.slice(6).trim();
      }
      continue;
    }

    if (kind === "add") current.additions += 1;
    if (kind === "del") current.deletions += 1;
    current.lines.push({ kind, text: line });
  }

  pushCurrent();
  return files;
}

const LINE_STYLE: Record<DiffLineKind, string> = {
  add: "bg-emerald-500/[0.11] text-emerald-200",
  del: "bg-rose-500/[0.11] text-rose-200",
  hunk: "bg-accent/[0.08] text-accent-soft border-y border-line/60 py-0.5",
  meta: "text-ink-faint",
  context: "text-ink-muted",
};

export function ApprovalBanner({
  diff,
  loading,
  busy,
  error,
  onApprove,
  onReject,
}: ApprovalBannerProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const parsedFiles = useMemo(
    () => (diff?.diff ? parseUnifiedDiff(diff.diff) : []),
    [diff?.diff],
  );

  const totals = useMemo(
    () =>
      parsedFiles.reduce(
        (acc, file) => ({
          additions: acc.additions + file.additions,
          deletions: acc.deletions + file.deletions,
        }),
        { additions: 0, deletions: 0 },
      ),
    [parsedFiles],
  );

  const toggleFile = (path: string) => {
    setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  return (
    <Panel
      variant="frosted"
      className="ui-message-enter space-y-4 border-line-strong p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <GitPullRequest className="h-4 w-4 text-ink-secondary" />
            <h2 className="text-sm font-medium text-ink">
              Changes pending approval
            </h2>
            {diff && (
              <Badge mono size="sm" tone="muted">
                {diff.strategyId}
              </Badge>
            )}
            {parsedFiles.length > 0 && (
              <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                <span className="text-emerald-400">+{totals.additions}</span>
                <span className="text-rose-400">-{totals.deletions}</span>
              </span>
            )}
          </div>
          <p className="text-xs text-ink-muted">
            Isolated in a session workspace. Review the diff before merging into
            the repository.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onReject}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-elevated/60 px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
            <span>Discard</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onApprove}
            className="btn-neon-emerald inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            <span>Approve & merge</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span className="font-mono break-all">{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Loading session diff...
        </div>
      ) : diff ? (
        <div className="space-y-2.5">
          {parsedFiles.length > 0 ? (
            parsedFiles.map((file) => {
              const isCollapsed = Boolean(collapsed[file.path]);
              return (
                <div
                  key={file.path}
                  className="overflow-hidden rounded-lg border border-line bg-canvas/90"
                >
                  <button
                    type="button"
                    onClick={() => toggleFile(file.path)}
                    className="flex w-full items-center justify-between gap-2 bg-surface/80 px-3 py-2 text-left transition-colors hover:bg-surface-elevated/70"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
                      )}
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                      <span className="truncate font-mono text-xs text-ink">
                        {file.path}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                      {file.additions > 0 && (
                        <span className="text-emerald-400">
                          +{file.additions}
                        </span>
                      )}
                      {file.deletions > 0 && (
                        <span className="text-rose-400">-{file.deletions}</span>
                      )}
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="max-h-[340px] overflow-auto border-t border-line font-mono text-xs leading-relaxed">
                      {file.lines.map((line, index) => (
                        <div
                          key={`${file.path}-${index}`}
                          className={cn(
                            "whitespace-pre px-3 py-[1px]",
                            LINE_STYLE[line.kind],
                          )}
                        >
                          {line.text || " "}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {diff.changedFiles.map((file) => (
                  <span
                    key={file}
                    className="rounded bg-surface-elevated/80 px-2 py-0.5 font-mono text-xs text-ink-subtle"
                  >
                    {file}
                  </span>
                ))}
              </div>
              <pre className="max-h-[320px] overflow-auto rounded-lg border border-line bg-canvas/90 p-3 font-mono text-xs leading-relaxed text-ink-muted">
                {diff.diff || "(No text diff available)"}
              </pre>
            </div>
          )}
        </div>
      ) : null}
    </Panel>
  );
}
