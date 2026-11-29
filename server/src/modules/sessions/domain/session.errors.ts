export type SessionErrorCode =
  | "SESSION_NOT_FOUND"
  | "NOT_AWAITING_APPROVAL"
  | "APPROVAL_CONFLICT";

export class SessionDomainError extends Error {
  readonly code: SessionErrorCode;

  constructor(code: SessionErrorCode, message: string) {
    super(message);
    this.name = "SessionDomainError";
    this.code = code;
  }
}
