import type { Context } from "hono";
import {
  Controller,
  Get,
  ValidateQuery,
} from "../../../../shared/http/controller.decorators";
import type { ProvidersUseCases } from "../../application/providers.usecases";
import {
  ListProvidersQuerySchema,
  type ListProvidersQueryDto,
} from "./providers.dto";

@Controller("/providers")
export class ProvidersController {
  constructor(private readonly useCases: ProvidersUseCases) {}

  @Get("/")
  @ValidateQuery(ListProvidersQuerySchema)
  async list(c: Context, query: ListProvidersQueryDto) {
    const providers = await this.useCases.list(query);
    return c.json({ providers });
  }

  @Get("/groups")
  async listGroups(c: Context) {
    const groups = await this.useCases.listGroups();
    return c.json({ groups });
  }

  @Get("/groups/:id")
  async getGroup(c: Context) {
    const groupId = c.req.param("id") ?? "";
    const group = await this.useCases.getGroupSummary(groupId);
    if (!group) {
      return c.json({ error: "Provider group not found" }, 404);
    }
    return c.json({ group });
  }
}
