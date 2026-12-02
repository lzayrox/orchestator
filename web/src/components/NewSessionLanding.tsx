import {
  FolderGit2,
  GitBranch,
  Layers,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { repoBasename } from "@/utils/projectPaths";

interface QuickPrompt {
  label: string;
  prompt: string;
  icon: typeof Sparkles;
}

const QUICK_PROMPTS: readonly QuickPrompt[] = [
  {
    label: "Audit architecture",
    prompt:
      "Audit the project architecture, detect layer violations, and propose prioritized improvements.",
    icon: Layers,
  },
  {
    label: "Security & errors",
    prompt:
      "Review error handling, input validation, and potential security vulnerabilities in the codebase.",
    icon: ShieldCheck,
  },
  {
    label: "Explain main flow",
    prompt:
      "Explain step by step how the main execution flow works in this repository.",
    icon: GitBranch,
  },
  {
    label: "Technical debt",
    prompt:
      "Identify technical debt, duplicated code, and monolithic files that are candidates for refactoring.",
    icon: Sparkles,
  },
];

interface NewSessionLandingProps {
  repoPath: string;
  availableProvidersCount: number;
  onSelectPrompt: (prompt: string) => void;
  children: ReactNode;
}

export function NewSessionLanding({
  repoPath,
  availableProvidersCount,
  onSelectPrompt,
  children,
}: NewSessionLandingProps) {
  const projectName = repoBasename(repoPath);

  return (
    <div className="relative flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,oklch(62%_0.21_264/0.11),transparent_70%)]" />

      <div className="relative z-10 flex w-full max-w-2xl flex-col items-center space-y-5">
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          <span
            title={repoPath}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/75 px-3 py-1 font-mono text-[11px] text-ink-secondary"
          >
            <FolderGit2 className="h-3.5 w-3.5 text-accent-soft" />
            <span className="max-w-[220px] truncate">{projectName}</span>
          </span>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/75 px-3 py-1 font-mono text-[11px] text-ink-muted">
            <span
              className={
                availableProvidersCount > 0
                  ? "h-1.5 w-1.5 rounded-full bg-emerald-400"
                  : "h-1.5 w-1.5 rounded-full bg-amber-400"
              }
            />
            <span>
              {availableProvidersCount}{" "}
              {availableProvidersCount === 1
                ? "model ready"
                : "models ready"}
            </span>
          </span>
        </div>

        <div className="w-full">{children}</div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {QUICK_PROMPTS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => onSelectPrompt(item.prompt)}
                className="panel-frosted inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-ink-secondary transition-colors hover:border-line-strong hover:bg-surface-elevated/80 hover:text-ink"
              >
                <Icon className="h-3.5 w-3.5 text-accent-soft" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
