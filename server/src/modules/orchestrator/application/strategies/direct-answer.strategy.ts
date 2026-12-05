import { z } from "zod";
import type { DoneEvent, OrchestratorAgent } from "@orchestrator/shared";
import { sumTokenUsage } from "../../../../utils/token-usage";
import { prependConversationContext } from "../../domain/conversation-context";
import type {
  OrchestrationStrategy,
  StrategyContext,
} from "../orchestrator.ports";
import type { SessionRepository } from "../../../sessions/domain/session.repository";

const DirectAnswerSchema = z.object({
  answer: z.string(),
});

export interface DirectAnswerStrategyDeps {
  sessions: SessionRepository;
  resolveModel: () => OrchestratorAgent | undefined;
  loadSystemPrompt: () => Promise<string>;
}

export class DirectAnswerStrategy implements OrchestrationStrategy {
  readonly strategy = "direct-answer" as const;
  private readonly sessions: SessionRepository;
  private readonly resolveModel: () => OrchestratorAgent | undefined;
  private readonly loadSystemPrompt: () => Promise<string>;

  constructor(deps: DirectAnswerStrategyDeps) {
    this.sessions = deps.sessions;
    this.resolveModel = deps.resolveModel;
    this.loadSystemPrompt = deps.loadSystemPrompt;
  }

  async execute(ctx: StrategyContext): Promise<void> {
    const answerModel = this.resolveModel();
    if (!answerModel) {
      throw new Error("No model available for direct answer.");
    }

    const answerNode = await ctx.nodes.startNode({
      id: `${ctx.turnId}:direct-answer`,
      parentNodeId: ctx.parentNodeId,
      kind: "direct-answer",
      depth: ctx.depth,
      title: "Direct Answer",
      group: answerModel.group,
      model: answerModel.model,
      input: { userGoal: ctx.input.userGoal },
    });

    try {
      const basePrompt = await this.loadSystemPrompt();
      const systemPrompt = ctx.decision.language
        ? `${basePrompt}\n\n[Output Language: ${ctx.decision.language}]`
        : basePrompt;

      const { data: reply, usage: replyUsage } =
        await answerModel.generateStructured({
          systemPrompt,
          userPrompt: prependConversationContext(
            ctx.input.userGoal,
            ctx.conversationContext?.directAnswer,
          ),
          schema: DirectAnswerSchema,
          signal: ctx.signal,
          onProgress: (entry) => {
            ctx.nodes.appendLog(answerNode.id, entry);
          },
        });

      if (ctx.signal?.aborted) {
        throw new Error("Execution aborted by client.");
      }

      const durationMs = ctx.timer.elapsedMs();
      const payload: DoneEvent = {
        sessionId: ctx.sessionId,
        strategy: "direct-answer",
        success: true,
        answer: reply.answer,
        group: answerModel.group,
        model: answerModel.model,
        durationMs,
        usage: sumTokenUsage([ctx.decision.usage, replyUsage]),
      };

      await ctx.nodes.completeNode(answerNode.id, {
        status: "completed",
        durationMs: answerNode.elapsedMs(),
        group: answerModel.group,
        model: answerModel.model,
        usage: replyUsage,
        output: { answer: reply.answer },
      });

      this.sessions.completeSession(
        ctx.sessionId,
        payload,
        durationMs,
        "completed",
        ctx.turnId,
      );
      await ctx.emit("done", payload);
    } catch (err) {
      await ctx.nodes.completeNode(answerNode.id, {
        status: "failed",
        durationMs: answerNode.elapsedMs(),
        group: answerModel.group,
        model: answerModel.model,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }
}
