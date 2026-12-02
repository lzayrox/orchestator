import type { Context } from "hono";
import {
  Controller,
  Delete,
  Get,
  Post,
  ValidateQuery,
} from "../../../../shared/http/controller.decorators";
import type { SessionUseCases } from "../../application/session.usecases";
import {
  ListSessionsQuerySchema,
  type ListSessionsQueryDto,
} from "./sessions.dto";

@Controller("/sessions")
export class SessionsController {
  constructor(private readonly useCases: SessionUseCases) {}

  @Get("/")
  @ValidateQuery(ListSessionsQuerySchema)
  list(c: Context, query: ListSessionsQueryDto) {
    return c.json({
      sessions: this.useCases.list(query.limit, query.offset),
    });
  }

  @Get("/:id")
  getById(c: Context) {
    return c.json(this.useCases.getById(c.req.param("id") ?? ""));
  }

  @Get("/:id/diff")
  async getDiff(c: Context) {
    const diff = await this.useCases.getDiff(c.req.param("id") ?? "");
    return c.json(diff);
  }

  @Post("/:id/approve")
  async approve(c: Context) {
    const result = await this.useCases.approve(c.req.param("id") ?? "");
    return c.json(result);
  }

  @Post("/:id/reject")
  async reject(c: Context) {
    const result = await this.useCases.reject(c.req.param("id") ?? "");
    return c.json(result);
  }

  @Delete("/:id")
  async delete(c: Context) {
    const result = await this.useCases.delete(c.req.param("id") ?? "");
    return c.json(result);
  }
}
