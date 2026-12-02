import type { ProviderRegistryPort } from "../../providers/domain/provider-registry.port";
import type { WorkerAgent } from "../../providers/domain/types";
import type { WorkspaceOptions } from "../../orchestrator/application/orchestrator.ports";
import type { TaskWorkspace } from "../infrastructure/workspace";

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
