import type { DoneEvent, RouteEvent } from "./events";
import type { ExecutionNode } from "./execution-node";
import type { ExecutionPlan } from "./subtask";

export type SessionStrategy = "direct-answer" | "single-worker" | "full-dag";

export type SessionStatus =
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed";

export type SubtaskStatus = "pending" | "running" | "completed" | "failed";

export interface SessionApprovalInfo {
  strategyId: "git-worktree" | "temp-copy";
  workspacePath: string;
  branchName?: string;
  baseCommit?: string;
  baselineHashes?: Record<string, string>;
  changedFiles: string[];
}

export interface SessionDiff {
  sessionId: string;
  strategyId: "git-worktree" | "temp-copy";
  branchName?: string;
  changedFiles: string[];
  diff: string;
}

export interface Session {
  id: string;
  title?: string | null;
  userGoal: string;
  repoPath: string;
  strategy: SessionStrategy | null;
  route?: RouteEvent | null;
  status: SessionStatus;
  plan: ExecutionPlan | null;
  result: DoneEvent | null;
  approval?: SessionApprovalInfo | null;
  errorMessage: string | null;
  durationMs: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface SubtaskRun {
  id: string;
  sessionId: string;
  turnId?: string | null;
  taskId: string;
  title: string;
  workerId: string;
  status: SubtaskStatus;
  summary: string | null;
  error: string | null;
  logs: string;
  durationMs: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface SessionTurn {
  id: string;
  sessionId: string;
  turnIndex: number;
  userGoal: string;
  strategy: SessionStrategy | null;
  route?: RouteEvent | null;
  status: SessionStatus;
  plan: ExecutionPlan | null;
  result: DoneEvent | null;
  errorMessage: string | null;
  durationMs: number | null;
  createdAt: number;
  updatedAt: number;
  subtasks: SubtaskRun[];
  nodes?: ExecutionNode[];
}

export interface SessionDetail {
  session: Session;
  subtasks: SubtaskRun[];
  turns: SessionTurn[];
  nodes?: ExecutionNode[];
}
