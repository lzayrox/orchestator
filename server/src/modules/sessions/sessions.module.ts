import {
  approveSessionChanges,
  cleanupSessionApproval,
  getSessionDiff,
  rejectSessionChanges,
} from "../worker/session-approval.service";
import {
  SessionUseCases,
  type SessionApprovalPort,
} from "./application/session.usecases";
import { createSessionsController } from "./infrastructure/http/sessions.controller";
import type { SessionRepository } from "./session.port";
import { sessionsRepo } from "./sqlite-session.repository";

const defaultApprovalPort: SessionApprovalPort = {
  getDiff: getSessionDiff,
  approve: approveSessionChanges,
  reject: rejectSessionChanges,
  cleanup: cleanupSessionApproval,
};

export interface SessionsModuleDeps {
  sessions?: SessionRepository;
  approval?: SessionApprovalPort;
}

export function createSessionsModule(deps: SessionsModuleDeps = {}) {
  const useCases = new SessionUseCases({
    sessions: deps.sessions ?? sessionsRepo,
    approval: deps.approval ?? defaultApprovalPort,
  });
  const routes = createSessionsController(useCases);

  return { routes, useCases };
}
