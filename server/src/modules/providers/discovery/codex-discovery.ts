import { spawn } from "node:child_process";
import readline from "node:readline";

interface CodexModelItem {
  id?: string;
  model?: string;
  hidden?: boolean;
}

interface CodexModelListResult {
  data?: CodexModelItem[];
  nextCursor?: string | null;
}

interface JsonRpcResponse {
  id?: number;
  result?: CodexModelListResult;
  error?: { message?: string };
}

const DISCOVERY_TIMEOUT_MS = 8_000;
const MAX_PAGES = 5;

export function discoverCodexModels(): Promise<string[]> {
  return new Promise((resolve) => {
    const server = spawn("codex", ["app-server"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const rl = readline.createInterface({ input: server.stdout });
    const models: string[] = [];
    let settled = false;
    let nextRequestId = 2;
    let pagesFetched = 0;

    const cleanup = () => {
      clearTimeout(timer);
      rl.close();
      if (!server.killed) {
        server.kill();
      }
    };

    const finish = (result: string[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const send = (payload: Record<string, unknown>) => {
      if (server.stdin.writable) {
        server.stdin.write(`${JSON.stringify(payload)}\n`);
      }
    };

    const timer = setTimeout(() => {
      finish(models);
    }, DISCOVERY_TIMEOUT_MS);

    rl.on("line", (line) => {
      if (!line.trim()) return;
      let msg: JsonRpcResponse;
      try {
        msg = JSON.parse(line) as JsonRpcResponse;
      } catch {
        return;
      }

      if (msg.id === 1) {
        if (msg.error) {
          finish([]);
          return;
        }
        send({ jsonrpc: "2.0", method: "initialized" });
        send({
          jsonrpc: "2.0",
          id: nextRequestId,
          method: "model/list",
          params: {},
        });
        return;
      }

      if (msg.id === nextRequestId) {
        if (msg.error || !msg.result) {
          finish(models);
          return;
        }

        for (const item of msg.result.data ?? []) {
          if (item.hidden) continue;
          const id = item.id ?? item.model;
          if (id) models.push(id);
        }

        pagesFetched++;
        const cursor = msg.result.nextCursor;
        if (cursor && pagesFetched < MAX_PAGES) {
          nextRequestId++;
          send({
            jsonrpc: "2.0",
            id: nextRequestId,
            method: "model/list",
            params: { cursor },
          });
          return;
        }

        finish(models);
      }
    });

    server.on("error", () => finish([]));
    server.on("exit", () => finish(models));

    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "orchestrator", version: "1.0.0" },
        capabilities: { experimentalApi: true },
      },
    });
  });
}
