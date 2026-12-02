import { useId } from "react";
import { cn } from "@/utils/cn";

interface GradientSpinnerProps {
  className?: string;
}

export function GradientSpinner({ className }: GradientSpinnerProps) {
  const id = useId();
  const gradientId = `spinner-grad-${id.replace(/:/g, "")}`;

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("h-3.5 w-3.5 shrink-0 animate-spin", className)}
    >
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="oklch(76% 0.17 215)" stopOpacity="1" />
          <stop offset="55%" stopColor="oklch(66% 0.22 265)" stopOpacity="0.9" />
          <stop offset="100%" stopColor="oklch(62% 0.22 292)" stopOpacity="0.1" />
        </linearGradient>
      </defs>
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeOpacity="0.12"
        strokeWidth="2.5"
      />
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke={`url(#${gradientId})`}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray="40 24"
      />
    </svg>
  );
}
