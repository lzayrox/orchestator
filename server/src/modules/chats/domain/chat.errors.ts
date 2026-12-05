export type ChatErrorCode =
  | "CHAT_NOT_FOUND"
  | "MODEL_NOT_FOUND"
  | "MODEL_NOT_STREAMABLE";

export class ChatDomainError extends Error {
  readonly code: ChatErrorCode;

  constructor(code: ChatErrorCode, message: string) {
    super(message);
    this.name = "ChatDomainError";
    this.code = code;
  }
}
