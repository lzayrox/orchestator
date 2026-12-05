import type { PlanEvent } from "@orchestrator/shared";
import { prependConversationContext } from "../../domain/conversation-context";
import type {
  OrchestrationStrategy,
  StrategyContext,
} from "../orchestrator.ports";
import type { PlanExecutionService } from "./plan-execution.service";

export class SingleWorkerStrategy implements OrchestrationStrategy {
  readonly strategy = "single-worker" as const;

  constructor(private readonly planExecutor: PlanExecutionService) {}

  async execute(ctx: StrategyContext): Promise<void> {
    const isReadOnly = ctx.decision.category === "question";
    const plan: PlanEvent = {
      goalSummary: ctx.input.userGoal,
      source: "router",
      group: ctx.decision.group,
      model: ctx.decision.model,
      durationMs: 0,
      subtasks: [
        {
          id: "task-1-direct",
          title: ctx.decision.category,
          kind: isReadOnly ? "audit" : "implement",
          mode: isReadOnly ? "read-only" : "write",
          instruction: prependConversationContext(
            ctx.input.userGoal,
            ctx.conversationContext?.singleWorker,
          ),
          targetFiles: ctx.decision.targetFiles,
          dependsOn: [],
          recommendedWorker: ctx.decision.recommendedWorker,
          complexity: "low",
        },
      ],
    };

    await this.planExecutor.execute(ctx, "single-worker", plan);
  }
}
