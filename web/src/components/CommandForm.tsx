import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Folder,
  FolderSync,
  ShieldCheck,
  Square,
  Trash2,
} from "lucide-react";
import type { OrchestrateRequest } from "../types/workbench";
import { cn } from "../utils/cn";

interface CommandFormProps {
  repoPath: string;
  routerId: string;
  plannerId: string;
  isRunning: boolean;
  hasRunData: boolean;
  onRun: (request: OrchestrateRequest) => void;
  onAbort: () => void;
  onClear: () => void;
}

function repoBasename(repoPath: string): string {
  const cleaned = repoPath.trim().replace(/\/+$/, "");
  if (!cleaned) return "Sin proyecto";
  const parts = cleaned.split("/");
  return parts[parts.length - 1] || cleaned;
}

export function CommandForm({
  repoPath,
  routerId,
  plannerId,
  isRunning,
  hasRunData,
  onRun,
  onAbort,
  onClear,
}: CommandFormProps) {
  const [userGoal, setUserGoal] = useState("");
  const [isolateWithoutGit, setIsolateWithoutGit] = useState(false);
  const [requireApproval, setRequireApproval] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [userGoal]);

  const submit = () => {
    if (!userGoal.trim() || !repoPath.trim() || isRunning) return;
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
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  };

  const canSubmit = Boolean(userGoal.trim() && repoPath.trim());

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-line bg-canvas/95 shadow-[0_10px_32px_rgba(0,0,0,0.45)]"
    >
      <div className="flex flex-wrap items-center gap-1.5 px-3.5 py-2">
        <span
          title={repoPath || "Selecciona un proyecto en el sidebar"}
          className="inline-flex max-w-[200px] items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-ink-secondary"
        >
          <Folder className="h-3.5 w-3.5 shrink-0 text-accent-soft" />
          <span className="truncate">{repoBasename(repoPath)}</span>
        </span>

        <span className="h-3.5 w-px bg-line" />

        <button
          type="button"
          onClick={() => setIsolateWithoutGit((prev) => !prev)}
          aria-pressed={isolateWithoutGit}
          title="Crea una copia temporal si el proyecto no tiene Git"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-all",
            isolateWithoutGit
              ? "chip-neon-indigo"
              : "border-transparent text-ink-muted hover:bg-surface-elevated/50 hover:text-ink-secondary",
          )}
        >
          <FolderSync className="h-3.5 w-3.5 shrink-0" />
          <span>Aislar sin Git</span>
        </button>

        <button
          type="button"
          onClick={() => setRequireApproval((prev) => !prev)}
          aria-pressed={requireApproval}
          title="Pausa antes de aplicar cambios para revisar el diff"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-all",
            requireApproval
              ? "chip-neon-amber"
              : "border-transparent text-ink-muted hover:bg-surface-elevated/50 hover:text-ink-secondary",
          )}
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span>Revisar diff</span>
        </button>
      </div>

      <div className="-mx-px -mb-px rounded-2xl border border-line-strong/80 bg-surface/95 px-4 pb-3 pt-3.5 transition-colors focus-within:border-accent/50 focus-within:ring-1 focus-within:ring-accent/20">
        <textarea
          ref={textareaRef}
          id="userGoal"
          rows={2}
          value={userGoal}
          onChange={(e) => setUserGoal(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Describe el objetivo para el orquestador..."
          className="block w-full resize-none bg-transparent text-sm leading-relaxed text-ink placeholder:text-ink-muted focus:outline-none"
        />

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {hasRunData && !isRunning && (
              <button
                type="button"
                onClick={onClear}
                title="Limpiar ejecucion actual"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-ink-muted transition-colors hover:bg-surface-elevated hover:text-ink"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Limpiar</span>
              </button>
            )}
            <span className="font-mono text-[11px] text-ink-faint">
              Ctrl+Enter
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
              title="Detener ejecucion"
              aria-label="Detener ejecucion"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-rose-500/45 bg-rose-500/15 text-rose-300 transition-all hover:bg-rose-500/25 active:scale-95"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              key="submit-btn"
              type="submit"
              disabled={!canSubmit}
              title="Ejecutar (Ctrl+Enter)"
              aria-label="Ejecutar"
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
