import type {
  InputHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../utils/cn";

type ControlSurface = "canvas" | "surface";

const SURFACE_CLASSES: Record<ControlSurface, string> = {
  canvas: "bg-canvas/90",
  surface: "bg-surface",
};

const CONTROL_BASE =
  "w-full rounded-lg border border-line placeholder-ink-placeholder outline-none transition-colors focus:border-accent/70 focus:ring-2 focus:ring-accent/20";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  surface?: ControlSurface;
}

export function Input({
  surface = "canvas",
  className,
  ...props
}: InputProps) {
  return (
    <input
      className={cn(
        CONTROL_BASE,
        SURFACE_CLASSES[surface],
        "px-3.5 py-2 text-sm text-ink",
        className,
      )}
      {...props}
    />
  );
}

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  surface?: ControlSurface;
}

export function Textarea({
  surface = "canvas",
  className,
  ...props
}: TextareaProps) {
  return (
    <textarea
      className={cn(
        CONTROL_BASE,
        SURFACE_CLASSES[surface],
        "resize-y px-3.5 py-2.5 text-sm text-ink",
        className,
      )}
      {...props}
    />
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  surface?: ControlSurface;
}

export function Select({
  surface = "canvas",
  className,
  ...props
}: SelectProps) {
  return (
    <div className="relative">
      <select
        className={cn(
          CONTROL_BASE,
          SURFACE_CLASSES[surface],
          "appearance-none py-2 pl-3 pr-8 text-xs text-ink-secondary",
          className,
        )}
        {...props}
      />
      <ChevronDown
        className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
        aria-hidden="true"
      />
    </div>
  );
}
