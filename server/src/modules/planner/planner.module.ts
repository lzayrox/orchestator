import { loadPrompt } from "../../prompts/loader";
import { projectInspector } from "../project-ecosystem/project-inspector";
import { registry } from "../providers/registry";
import type {
  PlannerPromptLoader,
  PlannerProviderPort,
  ProjectFilesPort,
} from "./application/planner.ports";
import { TaskPlanner } from "./application/task-planner.usecase";

export interface PlannerModuleDeps {
  providers?: PlannerProviderPort;
  projectFiles?: ProjectFilesPort;
  loadPrompt?: PlannerPromptLoader;
  defaultPlannerId?: string;
}

export function createPlannerModule(deps: PlannerModuleDeps = {}) {
  const planner = new TaskPlanner({
    providers: deps.providers ?? registry,
    projectFiles: deps.projectFiles ?? projectInspector,
    loadPrompt: deps.loadPrompt ?? loadPrompt,
    defaultPlannerId: deps.defaultPlannerId,
  });

  return { planner };
}
