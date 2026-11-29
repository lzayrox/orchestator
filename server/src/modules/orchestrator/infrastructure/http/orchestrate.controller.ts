import { Hono } from "hono";
import { z } from "zod";
import { mapDomainErrorToHttp } from "../../../../shared/http/http-error.mapper";
import { streamOrchestrateSSE } from "../../../../shared/http/sse-stream";
import type { OrchestrateTaskUseCase } from "../../orchestrate.usecase";
import { OrchestrateBodySchema } from "./orchestrate.dto";

export interface OrchestrateControllerDeps {
  useCase: OrchestrateTaskUseCase;
  validateRepoPath: (rawPath: string) => Promise<string>;
}

export function createOrchestrateController(
  deps: OrchestrateControllerDeps,
): Hono {
  const router = new Hono();

  router.post("/", async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = OrchestrateBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: z.treeifyError(parsed.error) }, 400);
    }

    let canonicalRepoPath: string;
    try {
      canonicalRepoPath = await deps.validateRepoPath(parsed.data.repoPath);
    } catch (err) {
      const mapped = mapDomainErrorToHttp(err);
      return c.json(mapped.body, mapped.status);
    }

    return streamOrchestrateSSE(c, async (emit, signal) => {
      await deps.useCase.execute(
        { ...parsed.data, repoPath: canonicalRepoPath },
        emit,
        signal,
      );
    });
  });

  return router;
}
