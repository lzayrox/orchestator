import type { ToolExecutionResult, WorktreeToolDefinition } from "./tool.port";
import { ToolSessionState } from "./tool-session";
import { editFilesTool } from "./handlers/edit-files.tool";
import { listFilesTool } from "./handlers/list-files.tool";
import { readFilesTool } from "./handlers/read-files.tool";
import { runCommandTool } from "./handlers/run-command.tool";
import { searchCodeTool } from "./handlers/search-code.tool";

export class WorktreeToolSession {
  private readonly state: ToolSessionState;

  constructor(
    private readonly registry: WorktreeToolRegistry,
    preloadedFiles: string[] = [],
  ) {
    this.state = new ToolSessionState(preloadedFiles);
  }

  execute(
    worktreePath: string,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ToolExecutionResult> {
    return this.registry.executeWithSession(
      worktreePath,
      name,
      args,
      this.state,
      signal,
    );
  }
}

export class WorktreeToolRegistry {
  private readonly tools = new Map<string, WorktreeToolDefinition>();

  constructor(initialTools: WorktreeToolDefinition[] = []) {
    for (const tool of initialTools) {
      this.register(tool);
    }
  }

  register(tool: WorktreeToolDefinition): this {
    this.tools.set(tool.name, tool);
    return this;
  }

  list(): WorktreeToolDefinition[] {
    return [...this.tools.values()];
  }

  isReadOnly(name: string): boolean {
    const tool = this.tools.get(name);
    return tool ? tool.readOnly : false;
  }

  formatProgressLabel(name: string, args: Record<string, unknown>): string {
    const tool = this.tools.get(name);
    if (!tool) return `${name}(...)`;
    return tool.formatLabel(args);
  }

  createSession(preloadedFiles: string[] = []): WorktreeToolSession {
    return new WorktreeToolSession(this, preloadedFiles);
  }

  async execute(
    worktreePath: string,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) return `Unknown tool: ${name}`;
    return tool.execute(worktreePath, args, signal);
  }

  async executeWithSession(
    worktreePath: string,
    name: string,
    args: Record<string, unknown>,
    session: ToolSessionState,
    signal?: AbortSignal,
  ): Promise<ToolExecutionResult> {
    const tool = this.tools.get(name);
    if (!tool) return { output: `Unknown tool: ${name}` };
    return tool.executeWithSession(worktreePath, args, session, signal);
  }
}

export const defaultWorktreeTools = new WorktreeToolRegistry([
  listFilesTool,
  searchCodeTool,
  readFilesTool,
  editFilesTool,
  runCommandTool,
]);
