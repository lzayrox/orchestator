import type { HTMLAttributes } from "react";
import { cn } from "../../utils/cn";

export type BadgeTone =
  | "neutral"
  | "soft"
  | "accent"
  | "bright"
  | "strong"
  | "muted"
  | "outline"
  | "alert"
  | "warning"
  | "success";

export type BadgeShape = "rounded" | "pill";
export type BadgeSize = "sm" | "md";

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  shape?: BadgeShape;
  size?: BadgeSize;
  mono?: boolean;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "border-line bg-surface/50 text-ink-muted",
  soft: "border-accent-soft/35 bg-accent-soft/15 text-ink-secondary",
  accent: "border-accent/45 bg-accent/20 text-ink-secondary",
  bright: "border-accent-bright/40 bg-accent-bright/15 text-ink",
  strong: "border-accent-strong/50 bg-accent-strong/20 text-ink-subtle",
  muted: "border-line-strong bg-surface-elevated/80 text-ink-subtle",
  outline: "border-line-strong bg-canvas text-ink-subtle",
  alert: "border-rose-500/35 bg-rose-500/15 text-rose-300",
  warning: "border-amber-500/35 bg-amber-500/15 text-amber-300",
  success: "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
};

const SHAPE_CLASSES: Record<BadgeShape, string> = {
  rounded: "rounded",
  pill: "rounded-full uppercase tracking-wider",
};

const SIZE_CLASSES: Record<BadgeSize, string> = {
  sm: "gap-1.5 px-2 py-0.5 text-xs",
  md: "gap-2 px-3 py-1 text-sm font-medium",
};

export function Badge({
  tone = "neutral",
  shape = "rounded",
  size = "sm",
  mono = false,
  className,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center border",
        SHAPE_CLASSES[shape],
        SIZE_CLASSES[size],
        TONE_CLASSES[tone],
        mono && "font-mono",
        className,
      )}
      {...props}
    />
  );
}

interface CountBadgeProps {
  count: number;
  active?: boolean;
  onAccent?: boolean;
  className?: string;
}

export function CountBadge({
  count,
  active = false,
  onAccent = false,
  className,
}: CountBadgeProps) {
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 font-mono text-[11px] leading-none",
        onAccent
          ? "bg-canvas/30 text-ink-on-accent"
          : active
            ? "bg-canvas/80 text-ink-muted"
            : "bg-canvas/50 text-ink-faint",
        className,
      )}
    >
      {count}
    </span>
  );
}
