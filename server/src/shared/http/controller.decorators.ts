import { Hono, type Context, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { mapDomainErrorToHttp } from "./http-error.mapper";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

export type RouteHandler<TPayload = unknown> = (
  c: Context,
  payload: TPayload,
) => Response | Promise<Response>;

type ValidatedRouteHandler<TData> = (
  c: Context,
  payload: TData,
) => Response | Promise<Response>;

type InvocableRouteHandler = (
  c: Context,
  payload?: unknown,
) => Response | Promise<Response>;

export interface RouteDefinition {
  method: HttpMethod;
  path: string;
  handlerName: string | symbol;
}

interface ValidationMetadata {
  body?: z.ZodType;
  query?: z.ZodType;
}

type Constructor = abstract new (...args: never[]) => object;

const controllerPrefixRegistry = new WeakMap<Function, string>();
const controllerRoutesRegistry = new WeakMap<
  Function,
  Map<string, RouteDefinition>
>();
const controllerValidationRegistry = new WeakMap<
  Function,
  Map<string | symbol, ValidationMetadata>
>();
const controllerClassMiddlewareRegistry = new WeakMap<
  Function,
  MiddlewareHandler[]
>();
const controllerMethodMiddlewareRegistry = new WeakMap<
  Function,
  Map<string | symbol, MiddlewareHandler[]>
>();

function normalizePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed || trimmed === "/") {
    return "/";
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function registerRoute(ctor: Function, route: RouteDefinition): void {
  let routes = controllerRoutesRegistry.get(ctor);
  if (!routes) {
    routes = new Map<string, RouteDefinition>();
    controllerRoutesRegistry.set(ctor, routes);
  }
  const key = `${route.method}:${route.path}:${String(route.handlerName)}`;
  routes.set(key, route);
}

function registerValidation(
  ctor: Function,
  handlerName: string | symbol,
  source: "body" | "query",
  schema: z.ZodType,
): void {
  let validations = controllerValidationRegistry.get(ctor);
  if (!validations) {
    validations = new Map<string | symbol, ValidationMetadata>();
    controllerValidationRegistry.set(ctor, validations);
  }
  const existing = validations.get(handlerName) ?? {};
  validations.set(handlerName, {
    ...existing,
    [source]: schema,
  });
}

function createRouteDecorator(method: HttpMethod) {
  return (path = "/") => {
    const normalizedPath = normalizePath(path);
    return function <TThis extends object, TPayload = unknown>(
      _value: (
        this: TThis,
        c: Context,
        payload: TPayload,
      ) => Response | Promise<Response>,
      context: ClassMethodDecoratorContext<
        TThis,
        (
          this: TThis,
          c: Context,
          payload: TPayload,
        ) => Response | Promise<Response>
      >,
    ): void {
      context.addInitializer(function () {
        registerRoute(this.constructor, {
          method,
          path: normalizedPath,
          handlerName: context.name,
        });
      });
    };
  };
}

function createValidationDecorator(source: "body" | "query") {
  return <TSchema extends z.ZodType>(schema: TSchema) => {
    return function <TThis extends object, TPayload = z.output<TSchema>>(
      _value: (
        this: TThis,
        c: Context,
        payload: TPayload,
      ) => Response | Promise<Response>,
      context: ClassMethodDecoratorContext<
        TThis,
        (
          this: TThis,
          c: Context,
          payload: TPayload,
        ) => Response | Promise<Response>
      >,
    ): void {
      context.addInitializer(function () {
        registerValidation(this.constructor, context.name, source, schema);
      });
    };
  };
}

export function Controller(prefix: string) {
  const normalizedPrefix = normalizePath(prefix);
  return function <T extends Constructor>(
    value: T,
    _context: ClassDecoratorContext<T>,
  ): void {
    controllerPrefixRegistry.set(value, normalizedPrefix);
  };
}

function registerMethodMiddlewares(
  ctor: Function,
  handlerName: string | symbol,
  middlewares: MiddlewareHandler[],
): void {
  let byMethod = controllerMethodMiddlewareRegistry.get(ctor);
  if (!byMethod) {
    byMethod = new Map<string | symbol, MiddlewareHandler[]>();
    controllerMethodMiddlewareRegistry.set(ctor, byMethod);
  }
  const existing = byMethod.get(handlerName) ?? [];
  const merged = [...middlewares];
  for (const mw of existing) {
    if (!merged.includes(mw)) {
      merged.push(mw);
    }
  }
  byMethod.set(handlerName, merged);
}

export function UseMiddleware(...middlewares: MiddlewareHandler[]) {
  return function <TValue>(
    value: TValue,
    context: ClassDecoratorContext | ClassMethodDecoratorContext,
  ): void {
    if (context.kind === "class") {
      const ctor = value as unknown as Function;
      const existing = controllerClassMiddlewareRegistry.get(ctor) ?? [];
      controllerClassMiddlewareRegistry.set(ctor, [
        ...middlewares,
        ...existing,
      ]);
      return;
    }

    context.addInitializer(function () {
      const ctor = (this as object).constructor;
      registerMethodMiddlewares(ctor, context.name, middlewares);
    });
  };
}

export const Get = createRouteDecorator("get");
export const Post = createRouteDecorator("post");
export const Put = createRouteDecorator("put");
export const Patch = createRouteDecorator("patch");
export const Delete = createRouteDecorator("delete");

export const ValidateBody = createValidationDecorator("body");
export const ValidateQuery = createValidationDecorator("query");

export function getControllerPrefix(controller: object): string | undefined {
  return controllerPrefixRegistry.get(controller.constructor);
}

export function getControllerRoutes(controller: object): RouteDefinition[] {
  const routes = controllerRoutesRegistry.get(controller.constructor);
  return routes ? [...routes.values()] : [];
}

export function buildControllerRouter(controller: object): Hono {
  const router = new Hono();
  const routes = getControllerRoutes(controller);
  const validations = controllerValidationRegistry.get(controller.constructor);
  const classMiddlewares =
    controllerClassMiddlewareRegistry.get(controller.constructor) ?? [];
  const methodMiddlewaresByName = controllerMethodMiddlewareRegistry.get(
    controller.constructor,
  );

  for (const mw of classMiddlewares) {
    router.use("*", mw);
  }

  for (const route of routes) {
    const handler = Reflect.get(controller, route.handlerName);
    if (typeof handler !== "function") {
      throw new Error(
        `Route handler "${String(route.handlerName)}" is not a function on ${controller.constructor.name}.`,
      );
    }

    const boundHandler = handler as InvocableRouteHandler;
    const validation = validations?.get(route.handlerName);
    const methodMiddlewares =
      methodMiddlewaresByName?.get(route.handlerName) ?? [];

    for (const mw of methodMiddlewares) {
      router.on(route.method.toUpperCase(), route.path, mw);
    }

    router[route.method](route.path, async (c) => {
      try {
        if (!validation) {
          return await boundHandler.call(controller, c);
        }

        let validatedBody: unknown;
        if (validation.body) {
          let raw: unknown;
          try {
            raw = await c.req.json();
          } catch {
            return c.json({ error: "Invalid JSON body" }, 400);
          }

          const parsedBody = validation.body.safeParse(raw);
          if (!parsedBody.success) {
            return c.json({ error: z.treeifyError(parsedBody.error) }, 400);
          }
          validatedBody = parsedBody.data;
        }

        let validatedQuery: unknown;
        if (validation.query) {
          const parsedQuery = validation.query.safeParse(c.req.query());
          if (!parsedQuery.success) {
            return c.json({ error: z.treeifyError(parsedQuery.error) }, 400);
          }
          validatedQuery = parsedQuery.data;
        }

        if (validation.body && validation.query) {
          return await boundHandler.call(controller, c, {
            body: validatedBody,
            query: validatedQuery,
          });
        }

        return await boundHandler.call(
          controller,
          c,
          validation.body ? validatedBody : validatedQuery,
        );
      } catch (err) {
        const mapped = mapDomainErrorToHttp(err);
        return c.json(mapped.body, mapped.status);
      }
    });
  }

  return router;
}

export function mountControllers(
  app: Hono,
  controllers: ReadonlyArray<object>,
): Hono {
  for (const controller of controllers) {
    const prefix = getControllerPrefix(controller);
    if (!prefix) {
      throw new Error(
        `Controller "${controller.constructor.name}" is missing the @Controller(prefix) decorator.`,
      );
    }
    app.route(prefix, buildControllerRouter(controller));
  }
  return app;
}
