import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type OpenAI from "openai";
import {
  normalizeToolCallName,
  OpenAICompatibleAdapter,
} from "./openai.adapter";
import { RouteDecisionSchema } from "../../router/domain/routing-policy";

interface StubCompletionResponse {
  choices: Array<{
    message: {
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

function createStubOpenAIClient(responses: StubCompletionResponse[]) {
  const calls: Array<{
    messages: Array<{ role: string; content: unknown }>;
    tools?: Array<{ type: string; function?: { name: string } }>;
  }> = [];

  const client = {
    chat: {
      completions: {
        create: async (params: {
          messages: Array<{ role: string; content: unknown }>;
          tools?: Array<{ type: string; function?: { name: string } }>;
        }) => {
          calls.push({ messages: params.messages, tools: params.tools });
          const next = responses.shift();
          if (!next) {
            throw new Error("Unexpected extra completion call");
          }
          return next;
        },
      },
    },
  } as unknown as OpenAI;

  return { client, calls };
}

function createAdapter(client: OpenAI): OpenAICompatibleAdapter {
  return new OpenAICompatibleAdapter({
    id: "odu:gemma-4-e4b",
    group: "odu",
    model: "gemma-4-e4b",
    client,
    capabilities: {
      canPlan: true,
      canWork: false,
      editsFilesNatively: false,
      supportsVision: false,
      costTier: "free",
      maxConcurrency: 4,
      roles: ["vision"],
      strengthTier: "fast",
    },
  });
}

describe("OpenAICompatibleAdapter.generateStructured repair retry", () => {
  test("repairs invalid enum category on retry and aggregates token usage", async () => {
    const { client, calls } = createStubOpenAIClient([
      {
        choices: [
          {
            message: {
              content: JSON.stringify({
                strategy: "single-worker",
                category: "audit",
                recommendedWorker: "codex:gpt-6.2-sol",
                targetFiles: [],
                reasoning: "Auditar componentes repetitivos en React.",
              }),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
      },
      {
        choices: [
          {
            message: {
              content: JSON.stringify({
                strategy: "single-worker",
                category: "question",
                recommendedWorker: "codex:gpt-6.2-sol",
                targetFiles: [],
                reasoning: "Auditar componentes repetitivos en React.",
              }),
            },
          },
        ],
        usage: { prompt_tokens: 150, completion_tokens: 45, total_tokens: 195 },
      },
    ]);

    const adapter = createAdapter(client);
    const result = await adapter.generateStructured({
      systemPrompt: "Classify userGoal.",
      userPrompt: "Me puedes auditar los componentes de React?",
      schema: RouteDecisionSchema,
    });

    expect(calls.length).toBe(2);
    const retryMessages = calls[1]?.messages ?? [];
    const repairPrompt = String(
      retryMessages[retryMessages.length - 1]?.content ?? "",
    );
    expect(repairPrompt).toContain("category");
    expect(result.data.category).toBe("question");
    expect(result.data.strategy).toBe("single-worker");
    expect(result.usage).toEqual({
      inputTokens: 250,
      outputTokens: 85,
      totalTokens: 335,
    });
  });

  test("repairs malformed JSON on retry", async () => {
    const { client, calls } = createStubOpenAIClient([
      {
        choices: [{ message: { content: "{not-valid-json" } }],
        usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
      },
      {
        choices: [
          {
            message: {
              content: JSON.stringify({
                strategy: "direct-answer",
                category: "question",
                recommendedWorker: "",
                targetFiles: [],
                reasoning: "Respuesta directa.",
              }),
            },
          },
        ],
        usage: { prompt_tokens: 80, completion_tokens: 30, total_tokens: 110 },
      },
    ]);

    const adapter = createAdapter(client);
    const result = await adapter.generateStructured({
      systemPrompt: "Classify userGoal.",
      userPrompt: "Que es Clean Architecture?",
      schema: RouteDecisionSchema,
    });

    expect(calls.length).toBe(2);
    expect(result.data.strategy).toBe("direct-answer");
    expect(result.usage?.totalTokens).toBe(170);
  });

  test("throws when repair retry still fails schema validation", async () => {
    const { client, calls } = createStubOpenAIClient([
      {
        choices: [
          {
            message: {
              content: JSON.stringify({
                strategy: "single-worker",
                category: "audit",
                recommendedWorker: "codex:gpt-6.2-sol",
                targetFiles: [],
                reasoning: "Auditar.",
              }),
            },
          },
        ],
      },
      {
        choices: [
          {
            message: {
              content: JSON.stringify({
                strategy: "single-worker",
                category: "still-invalid",
                recommendedWorker: "codex:gpt-6.2-sol",
                targetFiles: [],
                reasoning: "Auditar.",
              }),
            },
          },
        ],
      },
    ]);

    const adapter = createAdapter(client);
    await expect(
      adapter.generateStructured({
        systemPrompt: "Classify userGoal.",
        userPrompt: "Auditar front",
        schema: RouteDecisionSchema,
      }),
    ).rejects.toThrow();

    expect(calls.length).toBe(2);
  });

  test("hides and blocks edit_files when executeTask runs in read-only mode", async () => {
    const { client, calls } = createStubOpenAIClient([
      {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "call-1",
                  type: "function",
                  function: {
                    name: "edit_files",
                    arguments: JSON.stringify({ edits: [] }),
                  },
                },
              ],
            },
          },
        ],
      },
      {
        choices: [{ message: { content: "Read-only audit complete." } }],
      },
    ]);

    const adapter = createAdapter(client);
    const result = await adapter.executeTask({
      taskId: "audit-ui",
      instruction: "Inspect components",
      targetFiles: ["web/src/App.tsx"],
      mode: "read-only",
      worktreePath: "/tmp",
      timeoutMs: 10_000,
    });

    expect(result.success).toBe(true);
    expect(result.summary).toBe("Read-only audit complete.");
    const exposedToolNames = (calls[0]?.tools ?? []).map(
      (t) => t.function?.name,
    );
    expect(exposedToolNames).not.toContain("edit_files");
    expect(exposedToolNames).toContain("read_files");

    const secondCallMessages = calls[1]?.messages ?? [];
    const toolReply = secondCallMessages.find((m) => m.role === "tool");
    expect(String(toolReply?.content)).toContain("disabled in read-only mode");
  });

  test("performs a tool-free finalization turn when MAX_TOOL_STEPS is exhausted", async () => {
    const toolStepResponses: StubCompletionResponse[] = Array.from(
      { length: 12 },
      (_, idx) => ({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: `call-${idx}`,
                  type: "function",
                  function: {
                    name: "edit_files",
                    arguments: JSON.stringify({ edits: [] }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    );

    const { client, calls } = createStubOpenAIClient([
      ...toolStepResponses,
      {
        choices: [
          {
            message: {
              content: "Synthesized answer from gathered evidence.",
            },
          },
        ],
        usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
      },
    ]);

    const adapter = createAdapter(client);
    const result = await adapter.executeTask({
      taskId: "budget-wrapup",
      instruction: "Inspect everything",
      targetFiles: [],
      mode: "read-only",
      worktreePath: "/tmp",
      timeoutMs: 10_000,
    });

    expect(result.success).toBe(true);
    expect(result.summary).toBe("Synthesized answer from gathered evidence.");
    expect(calls.length).toBe(13);
    expect(calls[12]?.tools).toBeUndefined();
    expect(result.usage?.totalTokens).toBe(12 * 15 + 60);
  });

  test("preloads targetFiles into the first turn and respects custom maxToolSteps", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "orch-preload-"));
    try {
      await writeFile(
        join(tempDir, "App.tsx"),
        "export function App() { return null; }\n",
      );
      await writeFile(join(tempDir, "index.css"), '@import "tailwindcss";\n');

      const { client, calls } = createStubOpenAIClient([
        {
          choices: [{ message: { content: "Audited in a single turn." } }],
          usage: {
            prompt_tokens: 120,
            completion_tokens: 30,
            total_tokens: 150,
          },
        },
      ]);

      const progress: string[] = [];
      const adapter = createAdapter(client);
      const result = await adapter.executeTask(
        {
          taskId: "preload-audit",
          instruction: "Audit App and CSS",
          targetFiles: ["App.tsx", "index.css", "../escape.txt"],
          mode: "read-only",
          maxToolSteps: 3,
          worktreePath: tempDir,
          timeoutMs: 10_000,
        },
        (entry) =>
          progress.push(`[${entry.type.toUpperCase()}]: ${entry.text}\n`),
      );

      expect(result.success).toBe(true);
      expect(calls.length).toBe(1);
      const firstUserMessage = String(calls[0]?.messages[1]?.content ?? "");
      expect(firstUserMessage).toContain("=== App.tsx (lines 1-2 of 2) ===");
      expect(firstUserMessage).toContain("export function App()");
      expect(firstUserMessage).toContain("=== index.css (lines 1-2 of 2) ===");
      expect(firstUserMessage).toContain("Target files not preloaded");
      expect(firstUserMessage).toContain("../escape.txt");
      expect(progress.join("")).toContain(
        "preloaded 2 file(s): App.tsx, index.css",
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  test("honors custom maxToolSteps before running the finalization turn", async () => {
    const toolStepResponses: StubCompletionResponse[] = Array.from(
      { length: 2 },
      (_, idx) => ({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: `call-synth-${idx}`,
                  type: "function",
                  function: {
                    name: "edit_files",
                    arguments: JSON.stringify({ edits: [] }),
                  },
                },
              ],
            },
          },
        ],
      }),
    );

    const { client, calls } = createStubOpenAIClient([
      ...toolStepResponses,
      {
        choices: [{ message: { content: "Final synthesis." } }],
      },
    ]);

    const adapter = createAdapter(client);
    const result = await adapter.executeTask({
      taskId: "synth-budget",
      instruction: "Synthesize findings",
      targetFiles: [],
      mode: "read-only",
      maxToolSteps: 2,
      worktreePath: "/tmp",
      timeoutMs: 10_000,
    });

    expect(result.success).toBe(true);
    expect(result.summary).toBe("Final synthesis.");
    expect(calls.length).toBe(3);
    expect(calls[2]?.tools).toBeUndefined();
  });

  test("retries once without tools when model returns an empty final response before MAX_TOOL_STEPS", async () => {
    const { client, calls } = createStubOpenAIClient([
      {
        choices: [{ message: { content: "   " } }],
        usage: { prompt_tokens: 100, completion_tokens: 0, total_tokens: 100 },
      },
      {
        choices: [
          { message: { content: "Recovered audit summary with findings." } },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
      },
    ]);

    const adapter = createAdapter(client);
    const result = await adapter.executeTask({
      taskId: "empty-final-retry",
      instruction: "Audit bootstrap files",
      targetFiles: [],
      mode: "read-only",
      worktreePath: "/tmp",
      timeoutMs: 10_000,
    });

    expect(result.success).toBe(true);
    expect(result.summary).toBe("Recovered audit summary with findings.");
    expect(calls.length).toBe(2);
    expect(calls[1]?.tools).toBeUndefined();
    expect(result.usage?.totalTokens).toBe(250);
  });

  test("normalizes Harmony-suffixed tool names like search_codecommentary and read_filescommentary", () => {
    const known = new Set([
      "list_files",
      "search_code",
      "read_files",
      "edit_files",
      "run_command",
    ]);
    expect(normalizeToolCallName("search_codecommentary", known)).toBe(
      "search_code",
    );
    expect(normalizeToolCallName("read_filescommentary", known)).toBe(
      "read_files",
    );
    expect(normalizeToolCallName("functions.list_filesanalysis", known)).toBe(
      "list_files",
    );
    expect(normalizeToolCallName("unknown_tool", known)).toBe("unknown_tool");
  });
});
