import { createElement, type ComponentPropsWithoutRef } from "react";
import { cn } from "../../utils/cn";

type PanelElement = "div" | "section" | "aside" | "form";
export type PanelVariant = "default" | "card" | "frosted";

type PanelProps<T extends PanelElement = "div"> = {
  as?: T;
  variant?: PanelVariant;
  className?: string;
} & Omit<ComponentPropsWithoutRef<T>, "as" | "variant" | "className">;

const VARIANT_CLASSES: Record<PanelVariant, string> = {
  default: "rounded-xl border border-line bg-surface/50",
  card: "rounded-xl border border-line bg-surface/80 shadow-[inset_0_1px_0_0_oklch(100%_0_0/0.05)]",
  frosted: "rounded-xl panel-frosted",
};

export function Panel<T extends PanelElement = "div">({
  as,
  variant = "default",
  className,
  ...props
}: PanelProps<T>) {
  return createElement(as ?? "div", {
    ...props,
    className: cn(VARIANT_CLASSES[variant], className),
  });
}
