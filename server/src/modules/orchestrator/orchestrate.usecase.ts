import type { OrchestrateEventSink, SessionStrategy } from "@orchestrator/shared";
import { measureAsync, startTimer } from "../../utils/timer";
import type {
  OrchestrateInput,
  OrchestrationStrategy,
  RouterPort,
} from "./orchestrator.ports";
import type { SessionRepository } from "../sessions/session.port";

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
    const sessionId = crypto.randomUUID();
    const timer = startTimer();
    this.sessions.createSession(sessionId, input.userGoal, input.repoPath);

    try {
      if (signal?.aborted) {
        throw new Error("Execution aborted by client.");
      }

      await emit("session", { sessionId, timestamp: Date.now() });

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
          ),
        );

      if (signal?.aborted) {
        throw new Error("Execution aborted by client.");
      }

      this.sessions.setRoute(sessionId, decision.strategy);
      await emit("route", { ...decision, durationMs: routeDurationMs });

      const handler = this.strategies.get(decision.strategy);
      if (!handler) {
        throw new Error(
          `No orchestration strategy registered for "${decision.strategy}".`,
        );
      }

      if (signal?.aborted) {
        throw new Error("Execution aborted by client.");
      }

      await handler.execute({
        sessionId,
        input,
        decision,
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
      this.sessions.failSession(sessionId, message);
      await emit("error", { sessionId, message });
      return sessionId;
    }
  }
}
