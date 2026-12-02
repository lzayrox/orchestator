import { loadPrompt } from "../../prompts/loader";
import { registry } from "../providers/registry";
import type {
  RouterPromptLoader,
  RouterProviderPort,
} from "./application/router.ports";
import { TaskRouter } from "./application/task-router.usecase";

export interface RouterModuleDeps {
  providers?: RouterProviderPort;
  loadPrompt?: RouterPromptLoader;
  defaultRouterId?: string;
}

export function createRouterModule(deps: RouterModuleDeps = {}) {
  const router = new TaskRouter({
    providers: deps.providers ?? registry,
    loadPrompt: deps.loadPrompt ?? loadPrompt,
    defaultRouterId: deps.defaultRouterId,
  });

  return { router };
}
