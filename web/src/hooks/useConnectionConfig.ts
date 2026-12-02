import { useCallback, useState } from "react";
import type { ConnectionConfig } from "@/types/connection";
import { STORAGE_KEYS } from "@/utils/projectPaths";

const DEFAULT_API_URL =
  import.meta.env.VITE_API_URL ?? "http://localhost:3001";

export function useConnectionConfig() {
  const [config, setConfig] = useState<ConnectionConfig>(() => ({
    apiUrl: localStorage.getItem(STORAGE_KEYS.apiUrl) ?? DEFAULT_API_URL,
    apiToken: localStorage.getItem(STORAGE_KEYS.apiToken) ?? "",
  }));

  const updateConfig = useCallback((next: ConnectionConfig) => {
    setConfig(next);
    try {
      localStorage.setItem(STORAGE_KEYS.apiUrl, next.apiUrl);
      localStorage.setItem(STORAGE_KEYS.apiToken, next.apiToken);
    } catch {
      return;
    }
  }, []);

  return {
    config,
    updateConfig,
  };
}
