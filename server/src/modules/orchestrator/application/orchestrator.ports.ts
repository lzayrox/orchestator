import type {
  ExecutionPlan,
  OrchestrateEventSink,
  ProgressCallback,
  ProgressLogEntry,
  RouteCategory,
  SessionApprovalInfo,
  SessionStrategy,
  Subtask,
  TokenUsage,
  WorkerAgent,
  WorkerTaskOutput,
} from "@orchestrator/shared";

export interface VerificationCommandResult {
  label: string;
  passed: boolean;
  exitCode: number;
  output: string;
}

export interface VerificationSuiteResult {
  commandsRun: VerificationCommandResult[];
  passed: boolean;
  summary: string;
}

export interface VerificationPort {
  runVerificationSuite(
    repoPath: string,
    signal?: AbortSignal,
    onProgress?: ProgressCallback,
  ): Promise<VerificationSuiteResult | null>;
  selectNativeCodeWorker(excludeId?: string): Promise<WorkerAgent | null>;
  selectSynthesisWorkerId(
    complexity?: "low" | "medium" | "high",
  ): Promise<string | null>;
}

export interface SessionStagingHandle {
  readonly strategyId: "git-worktree" | "temp-copy";
  readonly path: string;
  inspectChanges(): Promise<SessionApprovalInfo | null>;
  cleanup(): Promise<void>;
}

export interface SessionStagingPort {
  createStaging(
    repoPath: string,
    sessionId: string,
  ): Promise<SessionStagingHandle>;
}

export interface OrchestratorTimer {
  elapsedMs(): number;
}

export interface RouteDecision {
  strategy: SessionStrategy;
  category: RouteCategory;
  complexity?: "low" | "medium" | "high";
  language?: string;
  recommendedWorker: string;
  targetFiles: string[];
  reasoning: string;
}

export interface RouteResult extends RouteDecision {
  group: string;
  model: string;
  usage?: TokenUsage;
}

export interface PlanRequest {
  userGoal: string;
  repoPath: string;
  orchestratorId?: string;
  complexity?: "low" | "medium" | "high";
  conversationContext?: string;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
}

export interface PlanResult extends ExecutionPlan {
  group: string;
  model: string;
  usage?: TokenUsage;
}

export interface WorkspaceOptions {
  isolateWithoutGit?: boolean;
  preferredStrategy?: string;
}

export interface WorkerMeta {
  group: string;
  model: string;
}

export interface RunnerCallbacks {
  onTaskStart?: (task: Subtask, workerId: string, meta: WorkerMeta) => void;
  onTaskProgress?: (taskId: string, entry: ProgressLogEntry) => void;
  onTaskComplete?: (task: Subtask, result: WorkerTaskOutput) => void;
  onTaskSkipped?: (
    task: Subtask,
    workerId: string,
    meta: WorkerMeta,
    failedDependencies: string[],
    result: WorkerTaskOutput,
  ) => void;
}

export interface PlanExecutionResult {
  success: boolean;
  results: Record<string, WorkerTaskOutput>;
  durationMs: number;
}

export interface OrchestrateInput {
  sessionId?: string;
  userGoal: string;
  repoPath: string;
  routerId?: string;
  plannerId?: string;
  isolateWithoutGit?: boolean;
  requireApproval?: boolean;
}

export interface RouterPort {
  classify(
    userGoal: string,
    routerId?: string,
    signal?: AbortSignal,
    onProgress?: ProgressCallback,
    conversationContext?: string,
  ): Promise<RouteResult>;
}

export interface SessionTitleGeneratorPort {
  generateTitle(
    userGoal: string,
    signal?: AbortSignal,
  ): Promise<string | null>;
}

export interface PlannerPort {
  createPlan(req: PlanRequest): Promise<PlanResult>;
}

export interface RunnerPort {
  runPlan(
    plan: ExecutionPlan,
    repoPath: string,
    options?: WorkspaceOptions & {
      callbacks?: RunnerCallbacks;
      signal?: AbortSignal;
      allowCommands?: boolean;
    },
  ): Promise<PlanExecutionResult>;
}

import type { ExecutionNodeTracker } from "./execution-node.tracker";

export interface StrategyContext {
  sessionId: string;
  turnId: string;
  turnIndex: number;
  parentNodeId: string;
  depth: number;
  nodes: ExecutionNodeTracker;
  input: OrchestrateInput;
  decision: RouteResult;
  conversationContext?: {
    directAnswer?: string;
    planner?: string;
    singleWorker?: string;
  };
  timer: OrchestratorTimer;
  emit: OrchestrateEventSink;
  signal?: AbortSignal;
}

export interface OrchestrationStrategy {
  readonly strategy: SessionStrategy;
  execute(ctx: StrategyContext): Promise<void>;
}
