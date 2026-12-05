import type { VerificationPort } from "../orchestrator/application/orchestrator.ports";
import type { SessionApprovalPort } from "../sessions/application/session.usecases";
import { registry } from "../providers/registry";
import { preloadTargetFiles } from "../providers/tools/preload-files";
import { buildRepoGraph } from "../repo-graph/repo-graph.builder";
import { formatNeighborhood } from "../repo-graph/repo-graph.formatter";
import { DagRunner, type DagRunnerDeps } from "./application/dag-runner.usecase";
import type { RepoGraphContextPort } from "./application/worker.ports";
import {
  approveSessionChanges,
  cleanupSessionApproval,
  getSessionDiff,
  rejectSessionChanges,
  sessionStagingAdapter,
} from "./infrastructure/session-approval.service";
import {
  runVerificationSuite,
  selectNativeCodeWorker,
  selectSynthesisWorkerId,
} from "./infrastructure/verify-repair";
import { workspaceManager } from "./infrastructure/workspace";

export const defaultVerificationPort: VerificationPort = {
  runVerificationSuite,
  selectNativeCodeWorker,
  selectSynthesisWorkerId,
};

export const defaultSessionApprovalPort: SessionApprovalPort = {
  getDiff: getSessionDiff,
  approve: approveSessionChanges,
  reject: rejectSessionChanges,
  cleanup: cleanupSessionApproval,
};

export const defaultRepoGraphContextPort: RepoGraphContextPort = {
  async build(repoPath: string) {
    const graph = await buildRepoGraph(repoPath);
    return {
      formatNeighborhood(targetFiles: string[]) {
        return formatNeighborhood(graph, targetFiles);
      },
    };
  },
};

export function createWorkerModule(deps: Partial<DagRunnerDeps> = {}) {
  const runner = new DagRunner({
    registry: deps.registry ?? registry,
    workspaceManager: deps.workspaceManager ?? workspaceManager,
    selectNativeCodeWorker:
      deps.selectNativeCodeWorker ?? selectNativeCodeWorker,
    repoGraph: deps.repoGraph ?? defaultRepoGraphContextPort,
    preloadFiles: deps.preloadFiles ?? preloadTargetFiles,
  });

  return {
    runner,
    verification: defaultVerificationPort,
    staging: sessionStagingAdapter,
    approval: defaultSessionApprovalPort,
  };
}
