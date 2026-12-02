import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Folder,
  FolderSync,
  ShieldCheck,
  Square,
  Trash2,
} from "lucide-react";
import type { OrchestrateRequest } from "@/types/orchestrate";
import { cn } from "@/utils/cn";
import { repoBasename } from "@/utils/projectPaths";

interface CommandFormProps {
  repoPath: string;
  routerId: string;
  plannerId: string;
  isRunning: boolean;
  disabled?: boolean;
  placeholder?: string;
  hasRunData: boolean;
  presetGoal?: { id: number; text: string } | null;
  onRun: (request: OrchestrateRequest) => void;
  onAbort: () => void;
  onClear: () => void;
}

export function CommandForm({
  repoPath,
  routerId,
  plannerId,
  isRunning,
  disabled = false,
  placeholder = "Describe the goal for the orchestrator...",
  hasRunData,
  presetGoal,
  onRun,
  onAbort,
  onClear,
}: CommandFormProps) {
  const [userGoal, setUserGoal] = useState("");
  const [isolateWithoutGit, setIsolateWithoutGit] = useState(false);
  const [requireApproval, setRequireApproval] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!presetGoal) return;
    setUserGoal(presetGoal.text);
    textareaRef.current?.focus();
  }, [presetGoal]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [userGoal]);

  const submit = () => {
    if (!userGoal.trim() || !repoPath.trim() || isRunning || disabled) return;
    onRun({
      userGoal: userGoal.trim(),
      repoPath: repoPath.trim(),
      ...(routerId ? { routerId } : {}),
      ...(plannerId ? { plannerId } : {}),
      ...(isolateWithoutGit ? { isolateWithoutGit: true } : {}),
      ...(requireApproval ? { requireApproval: true } : {}),
    });
    setUserGoal("");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? userGoal.length;
      const end = el.selectionEnd ?? userGoal.length;
      const next = `${userGoal.slice(0, start)}\n${userGoal.slice(end)}`;
      setUserGoal(next);
      requestAnimationFrame(() => {
        el.selectionStart = start + 1;
        el.selectionEnd = start + 1;
      });
      return;
    }

    if (!e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const canSubmit = Boolean(userGoal.trim() && repoPath.trim() && !disabled);

  return (
    <form onSubmit={handleSubmit} className="flex flex-col">
      <div className="-mb-2 flex w-full flex-wrap items-center gap-1.5 rounded-t-xl border border-b-0 border-line bg-canvas/90 px-3.5 pb-3.5 pt-2">
        <span
          title={repoPath || "Select a project in the sidebar"}
          className="inline-flex max-w-[200px] items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium text-ink-secondary"
        >
          <Folder className="h-3.5 w-3.5 shrink-0 text-accent-soft" />
          <span className="truncate">{repoBasename(repoPath)}</span>
        </span>

        <span className="h-3.5 w-px bg-line" />

        <button
          type="button"
          onClick={() => setIsolateWithoutGit((prev) => !prev)}
          aria-pressed={isolateWithoutGit}
          title="Create a temporary copy if the project does not use Git"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs transition-all",
            isolateWithoutGit
              ? "chip-neon-indigo"
              : "border-transparent text-ink-muted hover:bg-surface-elevated/50 hover:text-ink-secondary",
          )}
        >
          <FolderSync className="h-3.5 w-3.5 shrink-0" />
          <span>Isolate without Git</span>
        </button>

        <button
          type="button"
          onClick={() => setRequireApproval((prev) => !prev)}
          aria-pressed={requireApproval}
          title="Pause before applying changes to review the diff"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs transition-all",
            requireApproval
              ? "chip-neon-amber"
              : "border-transparent text-ink-muted hover:bg-surface-elevated/50 hover:text-ink-secondary",
          )}
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span>Review diff</span>
        </button>
      </div>

      <div className="relative z-10 rounded-xl border border-line-strong bg-surface/95 px-4 pb-3 pt-3.5 shadow-[0_10px_32px_rgba(0,0,0,0.45)] transition-colors focus-within:border-accent/70 focus-within:shadow-[0_10px_32px_rgba(0,0,0,0.45),0_0_0_2px_oklch(62%_0.21_264/0.18)]">
        <textarea
          ref={textareaRef}
          id="userGoal"
          rows={2}
          maxLength={20_000}
          disabled={disabled}
          value={userGoal}
          onChange={(e) => setUserGoal(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="block w-full resize-none bg-transparent text-sm leading-relaxed text-ink placeholder:text-ink-muted focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        />

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {hasRunData && !isRunning && (
              <button
                type="button"
                onClick={onClear}
                title="Clear current run"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-ink-muted transition-colors hover:bg-surface-elevated hover:text-ink"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            )}
            <span className="font-mono text-[11px] text-ink-faint">
              Enter to send · Ctrl+Enter new line
            </span>
          </div>

          {isRunning ? (
            <button
              key="abort-btn"
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onAbort();
              }}
              title="Stop run"
              aria-label="Stop run"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-rose-500/45 bg-rose-500/15 text-rose-300 transition-all hover:bg-rose-500/25 active:scale-95"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              key="submit-btn"
              type="submit"
              disabled={!canSubmit}
              title="Run (Enter)"
              aria-label="Run"
              className="btn-accent-refined inline-flex h-8 w-8 items-center justify-center rounded-full active:scale-95 disabled:cursor-not-allowed"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
