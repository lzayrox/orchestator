import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { ArrowUp, Square, Trash2 } from "lucide-react";

export interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onAbort: () => void;
  onClear?: () => void;
  isRunning: boolean;
  disabled?: boolean;
  canSubmit?: boolean;
  showClear?: boolean;
  clearTitle?: string;
  submitTitle?: string;
  submitAriaLabel?: string;
  abortTitle?: string;
  abortAriaLabel?: string;
  placeholder?: string;
  textareaId?: string;
  maxLength?: number;
  toolbar?: ReactNode;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
}

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  onAbort,
  onClear,
  isRunning,
  disabled = false,
  canSubmit,
  showClear = false,
  clearTitle = "Clear",
  submitTitle = "Send (Enter)",
  submitAriaLabel = "Send",
  abortTitle = "Stop",
  abortAriaLabel = "Stop",
  placeholder,
  textareaId,
  maxLength = 20_000,
  toolbar,
  textareaRef,
}: ChatComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const resolvedRef = textareaRef ?? internalRef;

  useEffect(() => {
    const el = resolvedRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [value, resolvedRef]);

  const effectiveCanSubmit =
    (canSubmit ?? Boolean(value.trim())) && !isRunning && !disabled;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanSubmit) return;
    onSubmit();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart ?? value.length;
      const end = el.selectionEnd ?? value.length;
      const next = `${value.slice(0, start)}\n${value.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        el.selectionStart = start + 1;
        el.selectionEnd = start + 1;
      });
      return;
    }

    if (!e.shiftKey) {
      e.preventDefault();
      if (!effectiveCanSubmit) return;
      onSubmit();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col">
      {toolbar && (
        <div className="-mb-2 flex w-full flex-wrap items-center gap-1.5 rounded-t-xl border border-b-0 border-line bg-canvas/90 px-3.5 pb-3.5 pt-2">
          {toolbar}
        </div>
      )}

      <div className="relative z-10 rounded-xl border border-line-strong bg-surface/95 px-4 pb-3 pt-3.5 shadow-[0_10px_32px_rgba(0,0,0,0.45)] transition-colors focus-within:border-accent/70 focus-within:shadow-[0_10px_32px_rgba(0,0,0,0.45),0_0_0_2px_oklch(62%_0.21_264/0.18)]">
        <textarea
          ref={resolvedRef}
          id={textareaId}
          rows={2}
          maxLength={maxLength}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="block w-full resize-none bg-transparent text-sm leading-relaxed text-ink placeholder:text-ink-muted focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        />

        <div className="mt-2.5 flex items-center justify-end gap-2">
          {isRunning ? (
            <button
              key="abort-btn"
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onAbort();
              }}
              title={abortTitle}
              aria-label={abortAriaLabel}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-rose-500/45 bg-rose-500/15 text-rose-300 transition-all hover:bg-rose-500/25 active:scale-95"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              key="submit-btn"
              type="submit"
              disabled={!effectiveCanSubmit}
              title={submitTitle}
              aria-label={submitAriaLabel}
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
