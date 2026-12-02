import type { ConnectionConfig } from "@/types/connection";
import type { ProviderOption } from "@/types/provider";
import { requestJson } from "@/api/http";

export interface ProviderFilters {
  available?: boolean;
  canPlan?: boolean;
  canWork?: boolean;
}

export async function fetchProviders(
  config: ConnectionConfig,
  filters?: ProviderFilters,
  signal?: AbortSignal,
): Promise<ProviderOption[]> {
  const params = new URLSearchParams();
  if (filters?.available !== undefined) {
    params.set("available", String(filters.available));
  }
  if (filters?.canPlan !== undefined) {
    params.set("canPlan", String(filters.canPlan));
  }
  if (filters?.canWork !== undefined) {
    params.set("canWork", String(filters.canWork));
  }

  const query = params.toString();
  const path = `/api/v1/providers${query ? `?${query}` : ""}`;
  const body = await requestJson<{ providers: ProviderOption[] }>(
    config,
    path,
    { errorPrefix: "while querying /api/v1/providers", signal },
  );

  return body.providers;
}
