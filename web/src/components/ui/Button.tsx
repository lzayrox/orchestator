import type { ButtonHTMLAttributes } from "react";
import { cn } from "../../utils/cn";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "surface"
  | "ghost"
  | "danger"
  | "tab"
  | "pill";
export type ButtonSize = "xs" | "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: "gap-1.5 rounded-md px-2.5 py-1 text-xs",
  sm: "gap-1.5 rounded-md px-3 py-1.5 text-xs",
  md: "gap-2 rounded-lg px-3.5 py-1.5 text-sm",
  lg: "gap-2 rounded-lg px-4 py-2 text-sm",
};

function resolveVariantClasses(variant: ButtonVariant, active: boolean): string {
  switch (variant) {
    case "primary":
      return "btn-accent-refined font-medium text-ink-on-accent active:scale-[0.98] disabled:cursor-not-allowed";
    case "secondary":
      return "border border-line bg-canvas text-ink-subtle hover:border-line-strong hover:text-ink";
    case "surface":
      return "border border-line bg-surface text-ink-subtle hover:border-line-strong hover:text-ink";
    case "ghost":
      return "text-ink-muted hover:bg-surface-elevated hover:text-ink";
    case "danger":
      return "border border-rose-500/40 bg-rose-500/15 font-medium text-rose-200 hover:bg-rose-500/25";
    case "tab":
      return active
        ? "border border-line-strong bg-surface-elevated font-medium text-ink shadow-xs"
        : "border border-transparent font-medium text-ink-muted hover:text-ink-secondary";
    case "pill":
      return active
        ? "bg-accent-strong font-medium uppercase tracking-wide text-ink-on-accent"
        : "uppercase tracking-wide text-ink-muted hover:bg-surface-elevated hover:text-ink-secondary";
  }
}

export function Button({
  variant = "secondary",
  size = "md",
  active = false,
  type = "button",
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center transition disabled:cursor-not-allowed",
        variant !== "primary" && "disabled:opacity-45",
        SIZE_CLASSES[size],
        resolveVariantClasses(variant, active),
        className,
      )}
      {...props}
    />
  );
}
