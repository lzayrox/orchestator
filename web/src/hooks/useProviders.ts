import { useCallback, useEffect, useRef, useState } from "react";
import { fetchProviders } from "@/api/providers.api";
import type { ConnectionConfig } from "@/types/connection";
import type { ProviderOption } from "@/types/provider";

export function useProviders(config: ConnectionConfig) {
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const reloadProviders = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setProvidersLoading(true);
    setProvidersError(null);
    try {
      const list = await fetchProviders(config, undefined, controller.signal);
      if (!controller.signal.aborted) {
        setProviders(list);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setProvidersError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!controller.signal.aborted) {
        setProvidersLoading(false);
      }
    }
  }, [config]);

  useEffect(() => {
    void reloadProviders();
    return () => {
      abortRef.current?.abort();
    };
  }, [reloadProviders]);

  return {
    providers,
    providersLoading,
    providersError,
    reloadProviders,
  };
}
