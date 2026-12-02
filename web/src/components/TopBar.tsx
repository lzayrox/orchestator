import { useState } from "react";
import { Activity, RefreshCw, Settings, X } from "lucide-react";
import type { ConnectionConfig } from "@/types/connection";
import type { ProviderOption } from "@/types/provider";
import { Button, Input } from "./ui";

interface TopBarProps {
  config: ConnectionConfig;
  onSaveConfig: (next: ConnectionConfig) => void;
  providers: ProviderOption[];
  providersLoading: boolean;
  providersError: string | null;
  onReloadProviders: () => void;
}

export function TopBar({
  config,
  onSaveConfig,
  providers,
  providersLoading,
  providersError,
  onReloadProviders,
}: TopBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(config.apiUrl);
  const [draftToken, setDraftToken] = useState(config.apiToken);

  const availableCount = providers.filter((p) => p.available).length;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig({ apiUrl: draftUrl.trim(), apiToken: draftToken.trim() });
    setSettingsOpen(false);
  };

  return (
    <header className="border-b border-line bg-surface/70 backdrop-blur">
      <div className="mx-auto flex w-full max-w-[1680px] items-center justify-between gap-4 px-6 py-3.5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/20 text-accent-bright ring-1 ring-accent/35">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-ink">
              Orchestrator Debug Workbench
            </h1>
            <p className="font-mono text-sm text-ink-muted">{config.apiUrl}</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={onReloadProviders}>
            <span
              className={`h-2 w-2 rounded-full ${
                providersError
                  ? "bg-rose-400 shadow-[0_0_8px_oklch(65%_0.22_15/0.6)]"
                  : availableCount > 0
                    ? "bg-emerald-400 shadow-[0_0_8px_oklch(72%_0.18_155/0.6)]"
                    : "bg-amber-400"
              }`}
            />
            {providersError
              ? "Disconnected"
              : `${availableCount}/${providers.length} active models`}
            <RefreshCw
              className={`h-3.5 w-3.5 text-ink-muted ${providersLoading ? "animate-spin" : ""}`}
            />
          </Button>

          <Button
            variant="secondary"
            onClick={() => {
              setDraftUrl(config.apiUrl);
              setDraftToken(config.apiToken);
              setSettingsOpen((prev) => !prev);
            }}
          >
            {settingsOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <Settings className="h-4 w-4" />
            )}
            Connection
          </Button>
        </div>
      </div>

      {settingsOpen && (
        <form
          onSubmit={handleSave}
          className="border-t border-line bg-canvas/90"
        >
          <div className="mx-auto grid w-full max-w-[1680px] grid-cols-1 gap-4 px-6 py-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink-muted">
                API URL
              </span>
              <Input
                type="url"
                surface="surface"
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder="http://localhost:3001"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink-muted">
                API Token (optional)
              </span>
              <Input
                type="password"
                surface="surface"
                value={draftToken}
                onChange={(e) => setDraftToken(e.target.value)}
                placeholder="Bearer token"
              />
            </label>
            <Button type="submit" variant="primary" size="sm">
              Save
            </Button>
          </div>
          {providersError && (
            <div className="mx-auto max-w-[1680px] px-6 pb-4 text-sm text-ink-subtle">
              {providersError}
            </div>
          )}
        </form>
      )}
    </header>
  );
}
