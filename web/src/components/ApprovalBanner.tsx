import { AlertCircle, Check, GitPullRequest, Loader2, X } from "lucide-react";
import type { SessionDiff } from "@orchestrator/shared";
import { Badge, Button, Panel } from "./ui";

interface ApprovalBannerProps {
  diff: SessionDiff | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  onApprove: () => void;
  onReject: () => void;
}

export function ApprovalBanner({
  diff,
  loading,
  busy,
  error,
  onApprove,
  onReject,
}: ApprovalBannerProps) {
  return (
    <Panel variant="frosted" className="space-y-4 border-accent/50 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <GitPullRequest className="h-4 w-4 text-accent-bright" />
            <h2 className="text-sm font-semibold text-ink">
              Cambios pendientes de aprobacion
            </h2>
            {diff && (
              <Badge mono size="sm" tone="accent">
                {diff.strategyId}
              </Badge>
            )}
          </div>
          <p className="text-sm text-ink-muted">
            Los cambios estan aislados en un workspace de sesion. Revisa el diff
            antes de integrarlos al repositorio.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="danger" disabled={busy} onClick={onReject}>
            <X className="h-4 w-4" />
            Descartar
          </Button>
          <Button variant="primary" disabled={busy} onClick={onApprove}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Check className="h-4 w-4" />
            )}
            Aprobar e integrar
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-accent/50 bg-surface-elevated/50 px-3.5 py-2.5 text-sm text-ink">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent-bright" />
          <span className="font-mono break-all">{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Cargando diff de la sesion...
        </div>
      ) : diff ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {diff.changedFiles.map((file) => (
              <span
                key={file}
                className="rounded bg-surface-elevated/80 px-2 py-0.5 font-mono text-sm text-ink-subtle"
              >
                {file}
              </span>
            ))}
          </div>

          <pre className="max-h-[360px] overflow-auto rounded-lg border border-line bg-canvas/90 p-4 font-mono text-sm leading-relaxed text-ink-secondary">
            {diff.diff || "(Sin diff textual disponible)"}
          </pre>
        </div>
      ) : null}
    </Panel>
  );
}
