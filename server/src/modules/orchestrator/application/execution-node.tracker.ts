import type {
  ExecutionNodeKind,
  ExecutionNodeStatus,
  OrchestrateEventSink,
  ProgressLogEntry,
  TokenUsage,
} from "@orchestrator/shared";
import { startTimer } from "../../../utils/timer";
import type { SessionRepository } from "../../sessions/domain/session.repository";
import type { OrchestratorTimer } from "./orchestrator.ports";

export interface StartNodeParams {
  id?: string;
  parentNodeId: string | null;
  kind: ExecutionNodeKind;
  depth: number;
  title: string;
  subtitle?: string | null;
  group?: string | null;
  model?: string | null;
  status?: ExecutionNodeStatus;
  input?: unknown;
  dependsOn?: string[];
  targetFiles?: string[];
}

export interface CompleteNodeParams {
  status: "completed" | "failed" | "skipped";
  durationMs: number;
  group?: string | null;
  model?: string | null;
  output?: unknown;
  usage?: TokenUsage | null;
  error?: string | null;
}

export interface ExecutionNodeHandle {
  id: string;
  elapsedMs: () => number;
}

export class ExecutionNodeTracker {
  private orderIndex = 0;

  constructor(
    private readonly sessionId: string,
    private readonly turnId: string,
    private readonly timer: OrchestratorTimer,
    private readonly sessions: SessionRepository,
    private readonly emit: OrchestrateEventSink,
  ) {}

  async startNode(params: StartNodeParams): Promise<ExecutionNodeHandle> {
    const id = params.id ?? `${this.turnId}:node-${this.orderIndex}`;
    const orderIndex = this.orderIndex++;
    const offsetMs = this.timer.elapsedMs();
    const clock = startTimer();

    const payload = {
      id,
      sessionId: this.sessionId,
      turnId: this.turnId,
      parentNodeId: params.parentNodeId,
      kind: params.kind,
      depth: params.depth,
      orderIndex,
      title: params.title,
      subtitle: params.subtitle ?? null,
      group: params.group ?? null,
      model: params.model ?? null,
      status: params.status ?? "running",
      input: params.input,
      dependsOn: params.dependsOn,
      targetFiles: params.targetFiles,
      offsetMs,
    };

    this.sessions.startNode?.(payload);
    await this.emit("node:start", payload);

    return {
      id,
      elapsedMs: () => clock.elapsedMs(),
    };
  }

  appendLog(nodeId: string, entry: ProgressLogEntry): void {
    this.sessions.appendNodeLog?.(nodeId, entry);
    void this.emit("node:progress", { nodeId, entry });
  }

  async completeNode(
    nodeId: string,
    params: CompleteNodeParams,
  ): Promise<void> {
    const payload = {
      nodeId,
      status: params.status,
      durationMs: params.durationMs,
      group: params.group ?? null,
      model: params.model ?? null,
      output: params.output,
      usage: params.usage ?? null,
      error: params.error ?? null,
    };

    this.sessions.completeNode?.(nodeId, payload);
    await this.emit("node:complete", payload);
  }
}
