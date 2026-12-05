import { useEffect, useRef, useState } from "react";
import { Folder, FolderSync, ShieldCheck } from "lucide-react";
import type { OrchestrateRequest } from "@/types/orchestrate";
import { cn } from "@/utils/cn";
import { repoBasename } from "@/utils/projectPaths";
import { ChatComposer } from "./ChatComposer";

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

  return (
    <ChatComposer
      value={userGoal}
      onChange={setUserGoal}
      onSubmit={submit}
      onAbort={onAbort}
      onClear={onClear}
      isRunning={isRunning}
      disabled={disabled}
      canSubmit={Boolean(userGoal.trim() && repoPath.trim())}
      showClear={hasRunData}
      clearTitle="Clear current run"
      submitTitle="Run (Enter)"
      submitAriaLabel="Run"
      abortTitle="Stop run"
      abortAriaLabel="Stop run"
      placeholder={placeholder}
      textareaId="userGoal"
      textareaRef={textareaRef}
      toolbar={
        <>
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
        </>
      }
    />
  );
}
