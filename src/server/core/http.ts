/**
 * The single entry point for every `/api/**` handler.
 *
 * Responsibilities, in order:
 *   1. correlation id
 *   2. security headers and CORS allowlist
 *   3. same-origin / CSRF assertion on state-changing methods
 *   4. rate limiting
 *   5. session resolution
 *   6. JSON body parsing with a size cap and zod validation
 *   7. error boundary that always returns the documented error shape
 *
 * Route files stay three lines: declare the handler, export it.
 */

import { z, type ZodType } from "zod";
import { ConfigError, getServerEnv } from "../config/env";
import { randomUuid } from "./crypto";
import { AppError, errorResponse, jsonResponse } from "./errors";
import { logger } from "./logger";
import { clientAddress, consumeRateLimit } from "./rate-limit";
import {
  clearedSessionCookie,
  ensureSession,
  requireGitHubSession,
  type SessionRecord,
} from "./session";

export const MAX_BODY_BYTES = 1_000_000;
export const CSRF_HEADER = "x-repochat-request";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface ApiContext<P> {
  request: Request;
  url: URL;
  params: P;
  requestId: string;
  session: SessionRecord;
  /** Appended to `Set-Cookie` on the outgoing response. */
  cookies: string[];
}

export type RateLimitProfile = "default" | "read" | "write" | "ask" | "strict";

export interface ApiRouteOptions {
  /**
   * Explicit requests per minute. Overrides `rateLimitProfile`. Resolved inside
   * the request rather than at module load, because reading configuration
   * during module evaluation would run before the environment is available.
   */
  rateLimitPerMinute?: number | undefined;
  /** Named limit resolved from configuration at request time. */
  rateLimitProfile?: RateLimitProfile | undefined;
  /** Set false for endpoints that must work before a session exists. */
  requiresSession?: boolean;
  /**
   * Requires that the caller's session carries a GitHub identity.
   *
   * GitHub OAuth sign-in is mandatory for every repository feature: a request
   * from a session that was never upgraded - including a brand-new anonymous
   * session minted for a caller with no cookie - is refused with 401 before the
   * handler runs. Every route that touches repositories, indexing, chats,
   * answers, code content or the caller's connected GitHub account sets this.
   */
  requireGitHub?: boolean;
  /**
   * Skip the same-origin assertion.
   *
   * Only for endpoints authenticated by something stronger than a cookie - in
   * practice one route, the GitHub webhook, which carries an HMAC over its raw
   * body and arrives with no browser headers at all. A cookie-authenticated
   * endpoint that set this would be CSRF-open, because a cross-site form post
   * cannot forge the header the normal path requires.
   */
  skipCsrf?: boolean;
  /** Log the client IP alongside the session id. */
  logClientAddress?: boolean;
}

function resolveRateLimit(options: ApiRouteOptions): number {
  if (options.rateLimitPerMinute !== undefined) return options.rateLimitPerMinute;
  try {
    const env = getServerEnv();
    switch (options.rateLimitProfile) {
      case "ask":
        // Asking costs an embedding call and a completion; it is by far the
        // most expensive thing this service does.
        return env.RATE_LIMIT_ASK_PER_MINUTE;
      case "write":
        return Math.min(env.RATE_LIMIT_PER_MINUTE, 10);
      case "strict":
        return 5;
      default:
        return env.RATE_LIMIT_PER_MINUTE;
    }
  } catch {
    return 60;
  }
}

type Handler<P> = (ctx: ApiContext<P>) => Promise<Response> | Response;

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

/**
 * Never throws.
 *
 * This runs on the response path *outside* the error boundary, so reading a
 * broken configuration here would replace a clean JSON error with an HTML
 * crash page and mask the real cause.
 */
function allowedOrigins(): string[] {
  try {
    return getServerEnv().FRONTEND_ORIGIN;
  } catch {
    return [];
  }
}

function applyStandardHeaders(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  headers.set("x-request-id", requestId);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

function applyCors(response: Response, origin: string | null): Response {
  const headers = new Headers(response.headers);
  const allowlist = allowedOrigins();
  headers.append("vary", "Origin");
  if (origin && allowlist.includes(origin)) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-credentials", "true");
    headers.set("access-control-expose-headers", "x-request-id");
  }
  return new Response(response.body, { status: response.status, headers });
}

function withCorsHeaders(status: number, headers: Headers, origin?: string | null): Response {
  const allowlist = allowedOrigins();
  const out = new Headers(headers);
  out.append("vary", "Origin");
  if (origin && allowlist.includes(origin)) {
    out.set("access-control-allow-origin", origin);
    out.set("access-control-allow-credentials", "true");
    out.set("access-control-expose-headers", "x-request-id");
  }
  return new Response(null, { status, headers: out });
}

// ---------------------------------------------------------------------------
// CSRF
// ---------------------------------------------------------------------------

/**
 * Cookie-authenticated state changes must be same-origin. Three independent
 * checks, because any one of them can be bypassed in some deployment:
 *  - `Sec-Fetch-Site` is set by the browser and cannot be forged by a form post
 *  - `Origin` must be in the configured allowlist (or absent for non-CORS clients)
 *  - a custom header is required, which forces a CORS preflight
 */
export function assertSameOrigin(request: Request): void {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new AppError("FORBIDDEN", {
      message: "Cross-site requests are not allowed.",
      logReason: `sec-fetch-site=${fetchSite}`,
    });
  }

  const origin = request.headers.get("origin");
  if (origin) {
    const allowlist = allowedOrigins();
    const requestHost = new URL(request.url).host;

    // Compared as parsed hosts, never as substrings. `origin.endsWith(host)`
    // accepts any origin whose tail happens to match, so
    // `https://notexample-localhost:8080` would pass a check meant for
    // `http://localhost:8080`. A suffix match on a host is the wrong primitive;
    // an exact host comparison is both correct and stricter.
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      throw new AppError("FORBIDDEN", {
        message: "Request origin is not allowed.",
        logReason: "origin header is not a parseable URL",
      });
    }

    if (!allowlist.includes(origin) && originHost !== requestHost) {
      throw new AppError("FORBIDDEN", {
        message: "Request origin is not allowed.",
        logReason: `origin ${origin}`,
      });
    }
  }

  if (!request.headers.has(CSRF_HEADER)) {
    throw new AppError("FORBIDDEN", {
      message: `Missing ${CSRF_HEADER} header.`,
      logReason: "csrf header absent",
    });
  }
}

// ---------------------------------------------------------------------------
// Body parsing
// ---------------------------------------------------------------------------

export async function readJson<T>(request: Request, schema: ZodType<T>): Promise<T> {
  const declared = request.headers.get("content-length");
  if (declared && Number(declared) > MAX_BODY_BYTES) {
    throw new AppError("PAYLOAD_TOO_LARGE", {
      message: "Request body is too large.",
      logReason: `content-length=${declared}`,
    });
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    throw new AppError("BAD_REQUEST", { message: "Could not read the request body." });
  }

  if (raw.length > MAX_BODY_BYTES) {
    throw new AppError("PAYLOAD_TOO_LARGE", { logReason: `body=${raw.length} bytes` });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw === "" ? "{}" : raw);
  } catch {
    throw new AppError("BAD_REQUEST", { message: "Request body must be valid JSON." });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", {
      message: "Request payload failed validation.",
      logReason: result.error.issues
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.code}`)
        .join(", "),
    });
  }
  return result.data;
}

export function queryParam(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name);
  return value === null || value === "" ? undefined : value;
}

export function pagination(
  url: URL,
  defaultLimit = 25,
  maxLimit = 100,
): { limit: number; offset: number } {
  const rawLimit = Number(url.searchParams.get("limit") ?? defaultLimit);
  const rawOffset = Number(url.searchParams.get("offset") ?? 0);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), maxLimit)
    : defaultLimit;
  const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;
  return { limit, offset };
}

export function ok<T>(data: T, status = 200): Response {
  return jsonResponse(data, { status });
}

export function created<T>(data: T): Response {
  return jsonResponse(data, { status: 201 });
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

// ---------------------------------------------------------------------------
// The wrapper
// ---------------------------------------------------------------------------

export function apiRoute<Params>(
  routeKey: string,
  handler: Handler<Params>,
  options: ApiRouteOptions = {},
): (input: { request: Request; params: Params }) => Promise<Response> {
  return async ({ request, params }): Promise<Response> => {
    const requestId = sanitizeRequestId(request.headers.get("x-request-id")) ?? randomUuid();
    const origin = request.headers.get("origin");
    const method = request.method.toUpperCase();
    const startedAt = Date.now();

    if (method === "OPTIONS") {
      const preflightHeaders = new Headers({
        "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
        "access-control-allow-headers": `content-type, ${CSRF_HEADER}, x-request-id`,
        "access-control-max-age": "600",
        "cache-control": "no-store",
      });
      return applyStandardHeaders(withCorsHeaders(204, preflightHeaders, origin), requestId);
    }

    const logContext = {
      requestId,
      routeKey,
      method,
      ...(options.logClientAddress ? { clientAddress: clientAddress(request) } : {}),
    };

    let sessionResult: Awaited<ReturnType<typeof ensureSession>> | undefined;

    try {
      if (!SAFE_METHODS.has(method) && options.skipCsrf !== true) assertSameOrigin(request);

      // A route that demands GitHub authentication has no callers without a
      // session, so the combination is a programming error rather than a
      // runtime condition.
      if (options.requireGitHub && options.requiresSession === false) {
        throw new AppError("INTERNAL_ERROR", {
          logReason: "requireGitHub cannot be combined with requiresSession: false",
        });
      }

      sessionResult = options.requiresSession === false ? undefined : await ensureSession(request);

      if (options.requireGitHub && sessionResult) {
        requireGitHubSession(sessionResult.session);
      }

      // Rate limiting applies whether or not there is a session. Keying only on
      // the session would leave `requiresSession: false` endpoints - the
      // webhook, health - with no limit at all, since nothing identifies them.
      //
      // A session just minted for a caller that sent no valid cookie must not
      // become the bucket key: every cookie-less request would otherwise get a
      // brand-new session id and therefore a brand-new budget, which is a
      // trivial way to bypass the limit. Such requests share one bucket per
      // address until the client starts sending its cookie back.
      const sessionKey = sessionResult
        ? sessionResult.setCookie
          ? "new-session"
          : sessionResult.session.id
        : "anonymous";
      const limit = resolveRateLimit(options);
      const bucket = `${routeKey}:${method}:${clientAddress(request)}:${sessionKey}`;
      const verdict = await consumeRateLimit(bucket, limit);
      if (!verdict.allowed) {
        throw new AppError("RATE_LIMITED", {
          retryAfterSeconds: verdict.retryAfterSeconds,
          logReason: `limit=${limit} path=${routeKey}`,
        });
      }

      const contextCookies = [...(sessionResult?.cookies ?? [])];

      const response = await handler({
        request,
        url: new URL(request.url),
        params,
        requestId,
        session: sessionResult?.session ?? { id: "", isAnonymous: true, githubLogin: null },
        cookies: contextCookies,
      });

      const withCookies = attachCookies(response, contextCookies);
      logger.info("request.completed", {
        ...logContext,
        status: withCookies.status,
        latencyMs: Date.now() - startedAt,
        ...(sessionResult ? { sessionId: sessionResult.session.id } : {}),
      });
      return applyStandardHeaders(applyCors(withCookies, origin), requestId);
    } catch (error) {
      const appError = toAppError(error);
      logger.error("request.failed", {
        ...logContext,
        status: appError.status,
        code: appError.code,
        latencyMs: Date.now() - startedAt,
        ...(appError.logReason ? { reason: appError.logReason } : {}),
        ...(sessionResult ? { sessionId: sessionResult.session.id } : {}),
        ...(error instanceof Error && !(error instanceof AppError) ? { error } : {}),
      });
      const isBadSession =
        appError.code === "UNAUTHORIZED" && appError.logReason?.includes("session");
      const errResponse = isBadSession
        ? attachCookies(errorResponse(appError, requestId), [clearedSessionCookie()])
        : errorResponse(appError, requestId);
      return applyStandardHeaders(applyCors(errResponse, origin), requestId);
    }
  };
}

function attachCookies(response: Response, cookies: string[]): Response {
  if (cookies.length === 0) return response;
  const headers = new Headers(response.headers);
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(response.body, { status: response.status, headers });
}

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ConfigError) {
    // A misconfigured server is an operational problem, not a client mistake,
    // but the client deserves a clean envelope instead of an HTML crash page.
    return new AppError("CONFIG_INVALID", { logReason: error.message });
  }
  if (error instanceof z.ZodError) {
    return new AppError("VALIDATION_FAILED", { logReason: "zod error outside readJson" });
  }
  return new AppError("INTERNAL_ERROR", { logReason: "unhandled exception", cause: error });
}

function sanitizeRequestId(value: string | null): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return /^[A-Za-z0-9._-]{8,128}$/.test(trimmed) ? trimmed : undefined;
}
