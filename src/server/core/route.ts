/**
 * The module route files are allowed to import.
 *
 * Why this exists
 * ---------------
 * A server route lives in `src/routes/`, which is also the TanStack Router route
 * tree that the browser bundles. Statically importing `./http` from a route file
 * therefore relies on the bundler dead-code-eliminating the `server.handlers`
 * property before it follows the import graph. That works today, but it is a
 * bundler-dependent guarantee, and `src/test/app-routing.test.tsx` - which
 * imports the route tree in jsdom - proves the imports really are live at module
 * scope.
 *
 * So this module imports the HTTP layer with a *dynamic* `import()`, which the
 * bundler can only resolve at request time on the server. A route file that
 * statically imports from here has no runtime path to any secret-bearing module.
 *
 * Usage:
 *
 *   export const Route = createFileRoute("/api/v1/repositories")({
 *     server: {
 *       handlers: {
 *         GET: defineRoute("/api/v1/repositories", ({ ok }) => async ({ session }) => {
 *           return ok({ repositories: [] });
 *         }),
 *       },
 *     },
 *   });
 */

import type { ApiContext, ApiRouteOptions } from "./http";
export type { ApiRouteOptions, RateLimitProfile } from "./http";
import { z, type ZodType } from "zod";

/** Everything a route handler is allowed to use, resolved from the HTTP layer. */
export interface ApiSurface {
  ok: <T>(data: T, status?: number) => Response;
  created: <T>(data: T) => Response;
  noContent: () => Response;
  readJson: <T>(request: Request, schema: ZodType<T>) => Promise<T>;
  queryParam: (url: URL, name: string) => string | undefined;
  pagination: (
    url: URL,
    defaultLimit?: number,
    maxLimit?: number,
  ) => { limit: number; offset: number };
  CSRF_HEADER: string;
  /** zod, for validating a request body inside the route itself. */
  z: typeof z;
  /** Propagates client disconnects so long handlers can stop early. */
  signal: (request: Request) => AbortSignal | undefined;
}

type SurfaceFactory = () => Promise<ApiSurface>;

const surfaceFactory: SurfaceFactory = async () => {
  const http = await import("./http");
  return {
    ok: http.ok,
    created: http.created,
    noContent: http.noContent,
    readJson: http.readJson,
    queryParam: http.queryParam,
    pagination: http.pagination,
    CSRF_HEADER: http.CSRF_HEADER,
    z,
    signal: (request: Request) => request.signal,
  };
};

export type RouteHandler<P> = (ctx: ApiContext<P>) => Promise<Response> | Response;

/**
 * Declares a server route. `define` runs on the server, after the HTTP layer has
 * been loaded, and returns the actual handler.
 */
export function defineRoute<Params = Record<string, string>>(
  routeKey: string,
  define: (api: ApiSurface) => RouteHandler<Params>,
  options: ApiRouteOptions = {},
): (input: { request: Request; params: Params }) => Promise<Response> {
  return async (input) => {
    const [api, http] = await Promise.all([surfaceFactory(), import("./http")]);
    const handler = define(api);
    return http.apiRoute<Params>(routeKey, handler, options)(input);
  };
}
