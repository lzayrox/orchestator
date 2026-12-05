import { buildControllerRouter } from "../../shared/http/controller.decorators";
import { LlmSessionTitleGenerator } from "../orchestrator/infrastructure/session-title.adapter";
import { registry } from "../providers/registry";
import type {
  ChatModelStreamerPort,
  ChatTitleGeneratorPort,
} from "./application/chat.ports";
import { ChatUseCases } from "./application/chat.usecases";
import type { ChatRepository } from "./domain/chat.repository";
import { RegistryChatStreamer } from "./infrastructure/chat-streamer.adapter";
import { ChatsController } from "./infrastructure/http/chats.controller";
import { chatsRepo } from "./infrastructure/persistence/sqlite-chat.repository";

export interface ChatsModuleDeps {
  chats?: ChatRepository;
  streamer?: ChatModelStreamerPort;
  titleGenerator?: ChatTitleGeneratorPort;
}

export function createChatsModule(deps: ChatsModuleDeps = {}) {
  const useCases = new ChatUseCases({
    chats: deps.chats ?? chatsRepo,
    streamer: deps.streamer ?? new RegistryChatStreamer(),
    titleGenerator:
      deps.titleGenerator ??
      new LlmSessionTitleGenerator({ providers: registry }),
  });
  const controller = new ChatsController(useCases);
  const routes = buildControllerRouter(controller);

  return {
    useCases,
    controller,
    routes,
  };
}
