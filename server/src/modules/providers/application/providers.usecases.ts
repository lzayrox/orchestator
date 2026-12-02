import type {
  ProviderEntrySummary,
  ProviderGroupSummary,
  ProviderRegistryPort,
} from "../domain/provider-registry.port";

export interface ListProvidersFilter {
  group?: string;
  available?: boolean;
  canPlan?: boolean;
  canWork?: boolean;
}

export class ProvidersUseCases {
  constructor(private readonly registry: ProviderRegistryPort) {}

  async list(filter: ListProvidersFilter = {}): Promise<ProviderEntrySummary[]> {
    const all = await this.registry.listAll();
    return all.filter((entry) => {
      if (filter.group && entry.group !== filter.group) return false;
      if (filter.available !== undefined && entry.available !== filter.available) {
        return false;
      }
      if (
        filter.canPlan !== undefined &&
        entry.capabilities.canPlan !== filter.canPlan
      ) {
        return false;
      }
      if (
        filter.canWork !== undefined &&
        entry.capabilities.canWork !== filter.canWork
      ) {
        return false;
      }
      return true;
    });
  }

  async listGroups(): Promise<ProviderGroupSummary[]> {
    return this.registry.listGroups();
  }

  async getGroupSummary(id: string): Promise<ProviderGroupSummary | null> {
    return this.registry.getGroupSummary(id);
  }
}
