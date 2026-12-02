import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/utils/cn";

interface CopyButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  size?: "xs" | "sm";
  className?: string;
}

export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  size = "sm",
  className,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setCopied(false);
      }, 1800);
    } catch {
      setCopied(false);
    }
  };

  const iconSize = size === "xs" ? "h-3 w-3" : "h-3.5 w-3.5";

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg border transition-all duration-300 ease-out active:scale-95",
        size === "xs" ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs",
        copied
          ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
          : "border-transparent bg-transparent text-ink-muted hover:bg-surface-elevated hover:text-ink",
        className,
      )}
    >
      <span className={cn("relative inline-flex shrink-0", iconSize)}>
        <Copy
          className={cn(
            "absolute inset-0 transition-all duration-300 ease-out",
            iconSize,
            copied
              ? "scale-50 -rotate-45 opacity-0"
              : "scale-100 rotate-0 opacity-100",
          )}
        />
        <Check
          className={cn(
            "absolute inset-0 text-emerald-400 transition-all duration-300 ease-out",
            iconSize,
            copied
              ? "scale-100 rotate-0 opacity-100"
              : "scale-50 rotate-45 opacity-0",
          )}
        />
      </span>
      <span className="transition-colors duration-300">
        {copied ? copiedLabel : label}
      </span>
    </button>
  );
}
