import type { Context } from "hono";
import {
  Controller,
  Post,
  ValidateBody,
} from "../../../../shared/http/controller.decorators";
import { streamOrchestrateSSE } from "../../../../shared/http/sse-stream";
import type { OrchestrateTaskUseCase } from "../../application/orchestrate.usecase";
import {
  OrchestrateBodySchema,
  type OrchestrateBodyDto,
} from "./orchestrate.dto";

export interface OrchestrateControllerDeps {
  useCase: OrchestrateTaskUseCase;
  validateRepoPath: (rawPath: string) => Promise<string>;
}

@Controller("/orchestrate")
export class OrchestrateController {
  constructor(private readonly deps: OrchestrateControllerDeps) {}

  @Post("/")
  @ValidateBody(OrchestrateBodySchema)
  async orchestrate(c: Context, body: OrchestrateBodyDto) {
    const canonicalRepoPath = await this.deps.validateRepoPath(body.repoPath);

    return streamOrchestrateSSE(c, async (emit, signal) => {
      await this.deps.useCase.execute(
        { ...body, repoPath: canonicalRepoPath },
        emit,
        signal,
      );
    });
  }
}
