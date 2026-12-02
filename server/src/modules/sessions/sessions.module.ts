import { buildControllerRouter } from "../../shared/http/controller.decorators";
import {
  approveSessionChanges,
  cleanupSessionApproval,
  getSessionDiff,
  rejectSessionChanges,
} from "../worker/infrastructure/session-approval.service";
import {
  SessionUseCases,
  type SessionApprovalPort,
} from "./application/session.usecases";
import { SessionsController } from "./infrastructure/http/sessions.controller";
import type { SessionRepository } from "./domain/session.repository";
import { sessionsRepo } from "./infrastructure/persistence/sqlite-session.repository";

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
  const controller = new SessionsController(useCases);
  const routes = buildControllerRouter(controller);

  return { controller, routes, useCases };
}
