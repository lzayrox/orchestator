import type { InputHTMLAttributes } from "react";
import { Check } from "lucide-react";
import { cn } from "../../utils/cn";

interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: string;
  onCheckedChange?: (checked: boolean) => void;
}

export function Checkbox({
  label,
  className,
  checked,
  disabled,
  onChange,
  onCheckedChange,
  ...props
}: CheckboxProps) {
  return (
    <label
      className={cn(
        "group inline-flex cursor-pointer select-none items-center gap-2 text-xs text-ink-muted transition-colors hover:text-ink-secondary",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => {
            onChange?.(e);
            onCheckedChange?.(e.target.checked);
          }}
          className="peer sr-only"
          {...props}
        />
        <span
          aria-hidden="true"
          className={cn(
            "flex h-4 w-4 items-center justify-center rounded-[5px] border transition",
            "peer-focus-visible:ring-2 peer-focus-visible:ring-accent/50 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-canvas",
            checked
              ? "btn-accent-refined border-accent/60 text-ink-on-accent"
              : "border-line-strong bg-canvas group-hover:border-ink-faint",
          )}
        >
          <Check
            className={cn(
              "h-3 w-3 stroke-[2.5] transition-transform duration-150",
              checked ? "scale-100 opacity-100" : "scale-75 opacity-0",
            )}
          />
        </span>
      </span>
      {label && <span>{label}</span>}
    </label>
  );
}
