import type {
  OrchestrateEventSink,
  SessionStrategy,
  SessionTurn,
} from "@orchestrator/shared";
import { ensureNotAborted } from "../../../utils/abort";
import { startTimer } from "../../../utils/timer";
import { SessionDomainError } from "../../sessions/domain/session.errors";
import type { SessionRepository } from "../../sessions/domain/session.repository";
import { buildConversationContext } from "../domain/conversation-context";
import { normalizeSessionTitle } from "../domain/session-title";
import { ExecutionNodeTracker } from "./execution-node.tracker";
import type {
  OrchestrateInput,
  OrchestrationStrategy,
  RouterPort,
  SessionTitleGeneratorPort,
} from "./orchestrator.ports";

export type { OrchestrateInput };

export interface OrchestrateUseCaseDeps {
  router: RouterPort;
  sessions: SessionRepository;
  strategies: OrchestrationStrategy[];
  titleGenerator?: SessionTitleGeneratorPort;
}

export class OrchestrateTaskUseCase {
  private readonly router: RouterPort;
  private readonly sessions: SessionRepository;
  private readonly strategies: Map<SessionStrategy, OrchestrationStrategy>;
  private readonly titleGenerator?: SessionTitleGeneratorPort;

  constructor(deps: OrchestrateUseCaseDeps) {
    this.router = deps.router;
    this.sessions = deps.sessions;
    this.strategies = new Map(deps.strategies.map((s) => [s.strategy, s]));
    this.titleGenerator = deps.titleGenerator;
  }

  private async generateAndEmitTitle(
    sessionId: string,
    userGoal: string,
    emit: OrchestrateEventSink,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!this.titleGenerator || signal?.aborted) {
      return;
    }
    try {
      const generated = await this.titleGenerator.generateTitle(
        userGoal,
        signal,
      );
      if (!generated || signal?.aborted) {
        return;
      }
      const normalized = normalizeSessionTitle(generated);
      if (!normalized) {
        return;
      }
      this.sessions.setTitle?.(sessionId, normalized);
      await emit("session:title", { sessionId, title: normalized });
    } catch {
      return;
    }
  }

  async execute(
    input: OrchestrateInput,
    emit: OrchestrateEventSink,
    signal?: AbortSignal,
  ): Promise<string> {
    const requestedSessionId = input.sessionId?.trim() || undefined;
    const sessionId = requestedSessionId ?? crypto.randomUUID();
    const turnId = crypto.randomUUID();
    const timer = startTimer();
    const nodes = new ExecutionNodeTracker(
      sessionId,
      turnId,
      timer,
      this.sessions,
      emit,
    );
    let turnIndex = 1;
    let previousTurns: SessionTurn[] = [];
    let effectiveInput: OrchestrateInput = input;
    let sessionCreatedOrTurnStarted = false;
    let primaryNodeId: string | null = null;
    let routeNodeId: string | null = null;
    let routeNodeCompleted = false;

    try {
      ensureNotAborted(signal);

      if (requestedSessionId) {
        const existing = this.sessions.getSession(requestedSessionId);
        if (!existing) {
          throw new SessionDomainError(
            "SESSION_NOT_FOUND",
            "Session not found.",
          );
        }
        if (existing.session.status === "running") {
          throw new SessionDomainError(
            "SESSION_RUNNING",
            "Session is currently running.",
          );
        }
        if (existing.session.status === "awaiting_approval") {
          throw new SessionDomainError(
            "APPROVAL_CONFLICT",
            "Session has pending changes awaiting approval. Approve or discard them before continuing.",
          );
        }
        effectiveInput = {
          ...input,
          repoPath: existing.session.repoPath,
        };
        previousTurns = existing.turns ?? [];
        turnIndex = previousTurns.length + 1;
        this.sessions.createTurn?.(
          sessionId,
          turnId,
          turnIndex,
          effectiveInput.userGoal,
        );
        sessionCreatedOrTurnStarted = true;
      } else {
        this.sessions.createSession(
          sessionId,
          effectiveInput.userGoal,
          effectiveInput.repoPath,
        );
        this.sessions.createTurn?.(
          sessionId,
          turnId,
          1,
          effectiveInput.userGoal,
        );
        sessionCreatedOrTurnStarted = true;
      }

      await emit("session", {
        sessionId,
        turnId,
        turnIndex,
        timestamp: Date.now(),
      });

      const titlePromise =
        !requestedSessionId && this.titleGenerator
          ? this.generateAndEmitTitle(
              sessionId,
              effectiveInput.userGoal,
              emit,
              signal,
            )
          : undefined;

      const primaryNode = await nodes.startNode({
        id: `${turnId}:primary`,
        parentNodeId: null,
        kind: "primary",
        depth: 0,
        title: `Turn ${turnIndex} · Execution`,
        subtitle: `turn-${turnIndex}`,
        input: {
          userGoal: effectiveInput.userGoal,
          repoPath: effectiveInput.repoPath,
        },
      });
      primaryNodeId = primaryNode.id;

      const routerContext = buildConversationContext(previousTurns, "router");
      const directAnswerContext = buildConversationContext(
        previousTurns,
        "direct-answer",
      );
      const plannerContext = buildConversationContext(previousTurns, "planner");

      const routeNode = await nodes.startNode({
        id: `${turnId}:route`,
        parentNodeId: primaryNode.id,
        kind: "route",
        depth: 1,
        title: "Router · Classification",
        input: {
          userGoal: effectiveInput.userGoal,
          repoPath: effectiveInput.repoPath,
          routerId: effectiveInput.routerId ?? "default",
        },
      });
      routeNodeId = routeNode.id;

      const decision = await this.router.classify(
        input.userGoal,
        input.routerId,
        signal,
        (entry) => {
          nodes.appendLog(routeNode.id, entry);
        },
        routerContext,
      );

      ensureNotAborted(signal);

      const routeDurationMs = routeNode.elapsedMs();
      const routeEvent = { ...decision, durationMs: routeDurationMs };
      this.sessions.setRoute(sessionId, decision.strategy, turnId, routeEvent);
      await nodes.completeNode(routeNode.id, {
        status: "completed",
        durationMs: routeDurationMs,
        group: decision.group,
        model: decision.model,
        usage: decision.usage,
        output: {
          strategy: decision.strategy,
          category: decision.category,
          complexity: decision.complexity,
          language: decision.language,
          recommendedWorker: decision.recommendedWorker,
          targetFiles: decision.targetFiles,
          reasoning: decision.reasoning,
        },
      });
      routeNodeCompleted = true;

      const handler = this.strategies.get(decision.strategy);
      if (!handler) {
        throw new Error(
          `No orchestration strategy registered for "${decision.strategy}".`,
        );
      }

      ensureNotAborted(signal);

      await handler.execute({
        sessionId,
        turnId,
        turnIndex,
        parentNodeId: primaryNode.id,
        depth: 1,
        nodes,
        input: effectiveInput,
        decision,
        conversationContext: {
          directAnswer: directAnswerContext,
          planner: plannerContext,
          singleWorker:
            decision.strategy === "single-worker"
              ? buildConversationContext(previousTurns, "single-worker")
              : undefined,
        },
        timer,
        emit,
        signal,
      });

      await titlePromise;
      await nodes.completeNode(primaryNode.id, {
        status: "completed",
        durationMs: primaryNode.elapsedMs(),
        output: { strategy: decision.strategy },
      });

      return sessionId;
    } catch (err) {
      const message = signal?.aborted
        ? "Execution aborted by client."
        : err instanceof Error
          ? err.message
          : String(err);
      if (routeNodeId && !routeNodeCompleted) {
        await nodes.completeNode(routeNodeId, {
          status: "failed",
          durationMs: timer.elapsedMs(),
          error: message,
        });
      }
      if (primaryNodeId) {
        await nodes.completeNode(primaryNodeId, {
          status: "failed",
          durationMs: timer.elapsedMs(),
          error: message,
        });
      }
      if (sessionCreatedOrTurnStarted) {
        this.sessions.failSession(sessionId, message, turnId);
      }
      await emit("error", { sessionId, message });
      return sessionId;
    }
  }
}
