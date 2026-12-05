import type { PlanEvent } from "@orchestrator/shared";
import { ensureNotAborted } from "../../../../utils/abort";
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
    const planNode = await ctx.nodes.startNode({
      id: `${ctx.turnId}:plan`,
      parentNodeId: ctx.parentNodeId,
      kind: "plan",
      depth: ctx.depth,
      title: "Planner · Execution DAG",
      input: {
        userGoal: ctx.input.userGoal,
        repoPath: ctx.input.repoPath,
        plannerId: ctx.input.plannerId ?? "auto",
      },
    });

    let plan: PlanEvent;
    try {
      const generated = await this.planner.createPlan({
        userGoal: ctx.input.userGoal,
        repoPath: ctx.input.repoPath,
        orchestratorId: ctx.input.plannerId,
        complexity: ctx.decision.complexity,
        conversationContext: ctx.conversationContext?.planner,
        signal: ctx.signal,
        onProgress: (entry) => {
          ctx.nodes.appendLog(planNode.id, entry);
        },
      });

      ensureNotAborted(ctx.signal);

      const durationMs = planNode.elapsedMs();
      plan = {
        ...generated,
        source: "planner",
        durationMs,
      };

      await ctx.nodes.completeNode(planNode.id, {
        status: "completed",
        durationMs,
        group: plan.group,
        model: plan.model,
        usage: plan.usage,
        output: {
          goalSummary: plan.goalSummary,
          subtasks: plan.subtasks.map((s) => ({
            id: s.id,
            title: s.title,
            recommendedWorker: s.recommendedWorker,
            dependsOn: s.dependsOn,
            complexity: s.complexity,
          })),
        },
      });
    } catch (err) {
      await ctx.nodes.completeNode(planNode.id, {
        status: "failed",
        durationMs: planNode.elapsedMs(),
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    await this.planExecutor.execute(ctx, "full-dag", plan, {
      skipPlanNode: true,
    });
  }
}
