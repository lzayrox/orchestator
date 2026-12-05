import type { ContentfulStatusCode } from "hono/utils/http-status";
import { RepoPathValidationError } from "../../config/security";
import { ChatDomainError } from "../../modules/chats/domain/chat.errors";
import { SessionDomainError } from "../../modules/sessions/domain/session.errors";

export interface HttpErrorResponse {
  status: ContentfulStatusCode;
  body: { error: string };
}

export function mapDomainErrorToHttp(err: unknown): HttpErrorResponse {
  if (err instanceof RepoPathValidationError) {
    const status: ContentfulStatusCode =
      err.code === "OUTSIDE_ALLOWED_ROOTS" ? 403 : 400;
    return { status, body: { error: err.message } };
  }

  if (err instanceof SessionDomainError) {
    const status: ContentfulStatusCode =
      err.code === "SESSION_NOT_FOUND" ? 404 : 409;
    return { status, body: { error: err.message } };
  }

  if (err instanceof ChatDomainError) {
    const status: ContentfulStatusCode =
      err.code === "CHAT_NOT_FOUND" || err.code === "MODEL_NOT_FOUND"
        ? 404
        : 400;
    return { status, body: { error: err.message } };
  }

  console.error("[http-error]", err);
  const message =
    process.env.NODE_ENV === "production"
      ? "Internal server error"
      : err instanceof Error
        ? err.message
        : String(err);

  return {
    status: 500,
    body: { error: message },
  };
}
