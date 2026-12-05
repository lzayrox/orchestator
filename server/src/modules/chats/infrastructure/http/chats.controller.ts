import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import {
  Controller,
  Delete,
  Get,
  Post,
  ValidateBody,
  ValidateQuery,
} from "../../../../shared/http/controller.decorators";
import type { ChatEventEmitter } from "../../application/chat.ports";
import type { ChatUseCases } from "../../application/chat.usecases";
import {
  ChatStreamBodySchema,
  ListChatsQuerySchema,
  type ChatStreamBodyDto,
  type ListChatsQueryDto,
} from "./chats.dto";

@Controller("/chats")
export class ChatsController {
  constructor(private readonly chats: ChatUseCases) {}

  @Get("/")
  @ValidateQuery(ListChatsQuerySchema)
  listChats(c: Context, query: ListChatsQueryDto) {
    return c.json({ chats: this.chats.listChats(query.limit, query.offset) });
  }

  @Get("/:id")
  getChat(c: Context) {
    const id = c.req.param("id") ?? "";
    return c.json(this.chats.getChat(id));
  }

  @Delete("/:id")
  deleteChat(c: Context) {
    const id = c.req.param("id") ?? "";
    this.chats.deleteChat(id);
    return c.json({ deleted: true, chatId: id });
  }

  @Post("/stream")
  @ValidateBody(ChatStreamBodySchema)
  streamChat(c: Context, body: ChatStreamBodyDto) {
    const abortController = new AbortController();
    const requestSignal = c.req.raw.signal;
    const onRequestAbort = () => abortController.abort();
    if (requestSignal.aborted) {
      abortController.abort();
    } else {
      requestSignal.addEventListener("abort", onRequestAbort, { once: true });
    }

    let eventId = 0;

    const response = streamSSE(c, async (stream) => {
      stream.onAbort(() => {
        abortController.abort();
      });

      const emit: ChatEventEmitter = async (event, data) => {
        if (abortController.signal.aborted) return;
        eventId += 1;
        await stream.writeSSE({
          id: String(eventId),
          event,
          data: JSON.stringify(data),
        });
      };

      try {
        await this.chats.streamMessage(body, emit, abortController.signal);
      } catch (err) {
        if (!abortController.signal.aborted) {
          eventId += 1;
          await stream.writeSSE({
            id: String(eventId),
            event: "chat:error",
            data: JSON.stringify({
              message: err instanceof Error ? err.message : String(err),
            }),
          });
        }
      } finally {
        requestSignal.removeEventListener("abort", onRequestAbort);
      }
    });

    response.headers.set("Cache-Control", "no-cache, no-transform");
    response.headers.set("X-Accel-Buffering", "no");
    return response;
  }
}
