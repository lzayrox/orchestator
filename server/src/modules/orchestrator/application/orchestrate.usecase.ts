import type {
  OrchestrateEventSink,
  SessionStrategy,
  SessionTurn,
} from "@orchestrator/shared";
import { ensureNotAborted } from "../../../utils/abort";
import { measureAsync, startTimer } from "../../../utils/timer";
import { SessionDomainError } from "../../sessions/domain/session.errors";
import type { SessionRepository } from "../../sessions/domain/session.repository";
import { buildConversationContext } from "../domain/conversation-context";
import type {
  OrchestrateInput,
  OrchestrationStrategy,
  RouterPort,
} from "./orchestrator.ports";

export type { OrchestrateInput };

export interface OrchestrateUseCaseDeps {
  router: RouterPort;
  sessions: SessionRepository;
  strategies: OrchestrationStrategy[];
}

export class OrchestrateTaskUseCase {
  private readonly router: RouterPort;
  private readonly sessions: SessionRepository;
  private readonly strategies: Map<SessionStrategy, OrchestrationStrategy>;

  constructor(deps: OrchestrateUseCaseDeps) {
    this.router = deps.router;
    this.sessions = deps.sessions;
    this.strategies = new Map(deps.strategies.map((s) => [s.strategy, s]));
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
    let turnIndex = 1;
    let previousTurns: SessionTurn[] = [];
    let effectiveInput: OrchestrateInput = input;
    let sessionCreatedOrTurnStarted = false;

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

      const routerContext = buildConversationContext(previousTurns, "router");
      const directAnswerContext = buildConversationContext(
        previousTurns,
        "direct-answer",
      );
      const plannerContext = buildConversationContext(previousTurns, "planner");

      const { value: decision, durationMs: routeDurationMs } =
        await measureAsync(() =>
          this.router.classify(
            input.userGoal,
            input.routerId,
            signal,
            (entry) => {
              void emit("task:progress", {
                taskId: "stage:route",
                entry,
              });
            },
            routerContext,
          ),
        );

      ensureNotAborted(signal);

      this.sessions.setRoute(sessionId, decision.strategy, turnId);
      await emit("route", { ...decision, durationMs: routeDurationMs });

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
        input: effectiveInput,
        decision,
        conversationContext: {
          directAnswer: directAnswerContext,
          planner: plannerContext,
        },
        timer,
        emit,
        signal,
      });

      return sessionId;
    } catch (err) {
      const message = signal?.aborted
        ? "Execution aborted by client."
        : err instanceof Error
          ? err.message
          : String(err);
      if (sessionCreatedOrTurnStarted) {
        this.sessions.failSession(sessionId, message, turnId);
      }
      await emit("error", { sessionId, message });
      return sessionId;
    }
  }
}
