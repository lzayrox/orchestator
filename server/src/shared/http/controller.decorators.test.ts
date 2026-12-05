import { describe, expect, test } from "bun:test";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { SessionDomainError } from "../../modules/sessions/domain/session.errors";
import {
  buildControllerRouter,
  Controller,
  Delete,
  Get,
  mountControllers,
  Post,
  UseMiddleware,
  ValidateBody,
  ValidateQuery,
} from "./controller.decorators";

const ListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const CreateItemSchema = z.object({
  name: z.string().min(2),
});

@Controller("/items")
class SampleController {
  constructor(private readonly label: string) {}

  @Get("/")
  @ValidateQuery(ListQuerySchema)
  list(c: Context, query: z.infer<typeof ListQuerySchema>) {
    return c.json({ label: this.label, limit: query.limit });
  }

  @Get("/:id")
  getById(c: Context) {
    const id = c.req.param("id");
    if (id === "missing") {
      throw new SessionDomainError("SESSION_NOT_FOUND", "Item not found");
    }
    return c.json({ id, label: this.label });
  }

  @Post("/")
  @ValidateBody(CreateItemSchema)
  create(c: Context, body: z.infer<typeof CreateItemSchema>) {
    return c.json({ created: body }, 201);
  }

  @Delete("/:id")
  remove(c: Context) {
    return c.json({ deleted: c.req.param("id") });
  }
}

class UndecoratedController {
  @Get("/")
  list(c: Context) {
    return c.json({ ok: true });
  }
}

describe("HTTP controller decorators", () => {
  test("validates query and body with Zod decorators and maps domain errors automatically", async () => {
    const router = buildControllerRouter(new SampleController("alpha"));

    const listRes = await router.request("/");
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({ label: "alpha", limit: 10 });

    const invalidQueryRes = await router.request("/?limit=0");
    expect(invalidQueryRes.status).toBe(400);

    const notFoundRes = await router.request("/missing");
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.json()).toEqual({ error: "Item not found" });

    const malformedJsonRes = await router.request("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    expect(malformedJsonRes.status).toBe(400);
    expect(await malformedJsonRes.json()).toEqual({
      error: "Invalid JSON body",
    });

    const invalidBodyRes = await router.request("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "a" }),
    });
    expect(invalidBodyRes.status).toBe(400);

    const createRes = await router.request("/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "demo" }),
    });
    expect(createRes.status).toBe(201);
    expect(await createRes.json()).toEqual({ created: { name: "demo" } });

    const deleteRes = await router.request("/42", { method: "DELETE" });
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ deleted: "42" });
  });

  test("mounts controllers using the @Controller prefix without leaking state across instances", async () => {
    const app = new Hono();
    mountControllers(app, [new SampleController("beta")]);

    const res = await app.request("/items/7");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "7", label: "beta" });
  });

  test("throws when mounting a controller without @Controller", () => {
    const app = new Hono();
    expect(() =>
      mountControllers(app, [new UndecoratedController()]),
    ).toThrow(/missing the @Controller/);
  });

  test("executes class-level and method-level @UseMiddleware in order", async () => {
    const trace: string[] = [];

    @Controller("/guarded")
    @UseMiddleware(async (c, next) => {
      trace.push("class");
      c.header("X-Class-Mw", "1");
      await next();
    })
    class GuardedController {
      @Get("/")
      @UseMiddleware(async (c, next) => {
        trace.push("method");
        c.header("X-Method-Mw", "1");
        await next();
      })
      index(c: Context) {
        trace.push("handler");
        return c.json({ ok: true });
      }
    }

    const app = new Hono();
    mountControllers(app, [new GuardedController()]);

    const res = await app.request("/guarded");
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Class-Mw")).toBe("1");
    expect(res.headers.get("X-Method-Mw")).toBe("1");
    expect(trace).toEqual(["class", "method", "handler"]);
  });

  test("supports combining @ValidateBody and @ValidateQuery on the same route", async () => {
    @Controller("/combined")
    class CombinedController {
      @Post("/")
      @ValidateBody(CreateItemSchema)
      @ValidateQuery(ListQuerySchema)
      create(
        c: Context,
        payload: {
          body: z.infer<typeof CreateItemSchema>;
          query: z.infer<typeof ListQuerySchema>;
        },
      ) {
        return c.json(payload, 201);
      }
    }

    const app = new Hono();
    mountControllers(app, [new CombinedController()]);

    const invalidQuery = await app.request("/combined?limit=0", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "ok" }),
    });
    expect(invalidQuery.status).toBe(400);

    const okRes = await app.request("/combined?limit=5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "combo" }),
    });
    expect(okRes.status).toBe(201);
    expect(await okRes.json()).toEqual({
      body: { name: "combo" },
      query: { limit: 5 },
    });
  });
});
