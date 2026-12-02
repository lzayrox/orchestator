import type { PlanEvent } from "@orchestrator/shared";
import { ensureNotAborted } from "../../../../utils/abort";
import { measureAsync } from "../../../../utils/timer";
import type {
  OrchestrationStrategy,
  PlannerPort,
  StrategyContext,
} from "../orchestrator.ports";
import type { PlanExecutionService } from "./plan-execution.service";

export interface FullDagStrategyDeps {
  planner: PlannerPort;
  planExecutor: PlanExecutionService;
}

export class FullDagStrategy implements OrchestrationStrategy {
  readonly strategy = "full-dag" as const;
  private readonly planner: PlannerPort;
  private readonly planExecutor: PlanExecutionService;

  constructor(deps: FullDagStrategyDeps) {
    this.planner = deps.planner;
    this.planExecutor = deps.planExecutor;
  }

  async execute(ctx: StrategyContext): Promise<void> {
    const { value: generated, durationMs } = await measureAsync(() =>
      this.planner.createPlan({
        userGoal: ctx.input.userGoal,
        repoPath: ctx.input.repoPath,
        orchestratorId: ctx.input.plannerId,
        complexity: ctx.decision.complexity,
        conversationContext: ctx.conversationContext?.planner,
        signal: ctx.signal,
        onProgress: (entry) => {
          void ctx.emit("task:progress", {
            taskId: "stage:plan",
            entry,
          });
        },
      }),
    );

    ensureNotAborted(ctx.signal);

    const plan: PlanEvent = {
      ...generated,
      source: "planner",
      durationMs,
    };

    await this.planExecutor.execute(ctx, "full-dag", plan);
  }
}
