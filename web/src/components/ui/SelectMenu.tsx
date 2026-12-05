import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../../utils/cn";

export interface SelectMenuOption {
  value: string;
  label: string;
  group?: string;
}

interface SelectMenuProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectMenuOption[];
  placeholder?: string;
  className?: string;
  placement?: "bottom" | "top";
  size?: "md" | "sm";
}

export function SelectMenu({
  value,
  onChange,
  options,
  placeholder = "Default (config.json)",
  className,
  placement = "bottom",
  size = "md",
}: SelectMenuProps) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState<number>(-1);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const allOptions: SelectMenuOption[] = [
    { value: "", label: placeholder },
    ...options,
  ];
  const selected =
    allOptions.find((opt) => opt.value === value) ?? allOptions[0]!;

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  const handleToggle = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        const currentIndex = allOptions.findIndex((opt) => opt.value === value);
        setHighlighted(currentIndex >= 0 ? currentIndex : 0);
      }
      return next;
    });
  };

  const handleSelect = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlighted(0);
      } else {
        setHighlighted((prev) => (prev + 1) % allOptions.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlighted(allOptions.length - 1);
      } else {
        setHighlighted(
          (prev) => (prev - 1 + allOptions.length) % allOptions.length,
        );
      }
      return;
    }
    if (event.key === "Enter" && open && highlighted >= 0) {
      event.preventDefault();
      const target = allOptions[highlighted];
      if (target) handleSelect(target.value);
    }
  };

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={handleToggle}
        onKeyDown={handleKeyDown}
        className={cn(
          "flex w-full items-center justify-between border bg-canvas/90 text-left text-xs text-ink-secondary outline-none transition-colors",
          size === "sm" ? "py-1 pl-2 pr-1.5" : "py-2 pl-3 pr-2.5",
          open
            ? placement === "top"
              ? "rounded-b-lg rounded-t-none border-accent/70 ring-2 ring-accent/20"
              : "rounded-t-lg rounded-b-none border-accent/70 ring-2 ring-accent/20"
            : "rounded-lg border-line hover:border-line-strong focus:border-accent/70 focus:ring-2 focus:ring-accent/20",
        )}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {selected.group ? (
            <>
              <span className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                {selected.group}
              </span>
              <span className="truncate font-mono text-ink-secondary">
                {selected.label}
              </span>
            </>
          ) : (
            <span className="truncate text-ink-secondary">{selected.label}</span>
          )}
        </span>
        <ChevronDown
          className={cn(
            "ml-2 h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform duration-150",
            open && "rotate-180 text-accent-soft",
          )}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className={cn(
            "ui-popover-enter absolute left-0 right-0 z-30 max-h-64 overflow-y-auto border border-accent/70 bg-canvas/95 p-1 shadow-2xl backdrop-blur-xl",
            placement === "top"
              ? "bottom-full -mb-px rounded-t-lg border-b-line"
              : "top-full -mt-px rounded-b-lg border-t-line",
          )}
        >
          {allOptions.map((option, index) => {
            const isSelected = option.value === value;
            const isHighlighted = index === highlighted;
            return (
              <div key={option.value || "__default__"}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlighted(index)}
                  onClick={() => handleSelect(option.value)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                    isSelected
                      ? "bg-accent/15 text-ink"
                      : isHighlighted
                        ? "bg-surface-elevated text-ink"
                        : "text-ink-secondary",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    {option.group ? (
                      <>
                        <span className="shrink-0 rounded bg-surface-elevated/90 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                          {option.group}
                        </span>
                        <span className="truncate font-mono">
                          {option.label}
                        </span>
                      </>
                    ) : (
                      <span className="truncate">{option.label}</span>
                    )}
                  </span>
                  {isSelected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-accent-bright" />
                  )}
                </button>
                {index === 0 && options.length > 0 && (
                  <div className="my-1 border-t border-line" />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
