import type { ProviderRegistryPort } from "../../providers/domain/provider-registry.port";
import type { WorkerAgent } from "../../providers/domain/types";
import type { WorkspaceOptions } from "../../orchestrator/application/orchestrator.ports";

export interface TaskWorkspace {
  path: string;
  strategyId: string;
  branchName?: string;
  hasChanges?: () => Promise<boolean>;
  mergeBack?: () => Promise<void>;
  cleanup: () => Promise<void>;
}

export type WorkerRegistryPort = Pick<
  ProviderRegistryPort,
  "get" | "getWorkers"
>;

export interface WorkspaceManagerPort {
  create(
    repoPath: string,
    taskId: string,
    options?: WorkspaceOptions,
  ): Promise<TaskWorkspace>;
}

export type NativeCodeWorkerSelector = (
  excludeId?: string,
) => Promise<WorkerAgent | null>;

export interface RepoGraphHandle {
  formatNeighborhood(targetFiles: string[]): string;
}

export interface RepoGraphContextPort {
  build(repoPath: string): Promise<RepoGraphHandle | null>;
}

export interface PreloadedFilesResult {
  preloadedFiles: string[];
  block: string;
}

export type FilePreloaderPort = (
  worktreePath: string,
  targetFiles: string[],
) => Promise<PreloadedFilesResult>;
