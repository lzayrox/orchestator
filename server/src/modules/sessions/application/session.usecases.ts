import type {
  Session,
  SessionApprovalInfo,
  SessionDetail,
  SessionDiff,
} from "@orchestrator/shared";
import { SessionDomainError } from "../domain/session.errors";
import type { SessionRepository } from "../domain/session.repository";

export interface SessionApprovalPort {
  getDiff(session: Session): Promise<SessionDiff>;
  approve(session: Session): Promise<{ changedFiles: string[] }>;
  reject(session: Session): Promise<void>;
  cleanup(repoPath: string, approval: SessionApprovalInfo): Promise<void>;
}

export interface SessionUseCasesDeps {
  sessions: SessionRepository;
  approval: SessionApprovalPort;
}

export class SessionUseCases {
  private readonly sessions: SessionRepository;
  private readonly approval: SessionApprovalPort;

  constructor(deps: SessionUseCasesDeps) {
    this.sessions = deps.sessions;
    this.approval = deps.approval;
  }

  list(limit: number, offset: number): Session[] {
    const safeLimit = Number.isFinite(limit)
      ? Math.min(Math.max(limit, 1), 100)
      : 50;
    const safeOffset = Number.isFinite(offset) ? Math.max(offset, 0) : 0;
    return this.sessions.listSessions(safeLimit, safeOffset);
  }

  getById(sessionId: string): SessionDetail {
    const detail = this.sessions.getSession(sessionId);
    if (!detail) {
      throw new SessionDomainError("SESSION_NOT_FOUND", "Session not found");
    }
    return detail;
  }

  async getDiff(sessionId: string): Promise<SessionDiff> {
    const detail = this.getById(sessionId);
    return this.approval.getDiff(detail.session);
  }

  async approve(
    sessionId: string,
  ): Promise<{ approved: true; sessionId: string; changedFiles: string[] }> {
    const detail = this.getById(sessionId);
    const latestTurnId = detail.turns[detail.turns.length - 1]?.id;
    const { changedFiles } = await this.approval.approve(detail.session);
    this.sessions.setApproval(sessionId, null);
    this.sessions.completeSession(
      sessionId,
      detail.session.result,
      detail.session.durationMs,
      "completed",
      latestTurnId,
    );
    return { approved: true, sessionId, changedFiles };
  }

  async reject(
    sessionId: string,
  ): Promise<{ rejected: true; sessionId: string }> {
    const detail = this.getById(sessionId);
    const latestTurnId = detail.turns[detail.turns.length - 1]?.id;
    await this.approval.reject(detail.session);
    this.sessions.setApproval(sessionId, null);
    this.sessions.failSession(
      sessionId,
      "Changes rejected by user.",
      latestTurnId,
    );
    return { rejected: true, sessionId };
  }

  async delete(sessionId: string): Promise<{ deleted: true }> {
    const detail = this.getById(sessionId);
    if (detail.session.approval) {
      try {
        await this.approval.cleanup(
          detail.session.repoPath,
          detail.session.approval,
        );
      } catch (err) {
        console.warn("[sessions] Failed to cleanup staging workspace:", err);
      }
    }
    this.sessions.deleteSession(sessionId);
    return { deleted: true };
  }
}
