// @vitest-environment node
/**
 * Integration tests for the request pipeline.
 *
 * These exercise the real `apiRoute` wrapper - the one every `/api/v1` handler
 * passes through - rather than testing its pieces in isolation. Everything
 * under test is production code: CSRF assertion, CORS allowlisting, rate
 * limiting, body-size capping, zod validation, the error boundary, cookie
 * attachment and the standard response headers.
 *
 * Only the database boundary is stubbed (`ensureSession`), because that is the
 * one collaborator that needs real credentials. The session it returns is
 * server-issued state, so stubbing it exercises the same code path a real
 * request takes.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionRecord, SessionResult } from "@/server/core/session";

const sessions: SessionRecord[] = [];
let current: SessionRecord | null = null;
let mintFreshSession = false;
let minted = 0;

vi.mock("@/server/core/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/core/session")>();
  return {
    ...actual,
    ensureSession: vi.fn(async (): Promise<SessionResult> => {
      // A caller with no valid cookie is issued a brand-new session on every
      // request. The rate limiter must not treat that new identity as a new
      // budget, or dropping the cookie bypasses the limit.
      if (mintFreshSession) {
        minted += 1;
        return {
          session: { id: `fresh-${minted}`, isAnonymous: true, githubLogin: null },
          setCookie: "repochat_session=signed-value",
          cookies: ["repochat_session=signed-value"],
        };
      }
      // The test decides who is calling, so it can hold one identity across
      // several requests (shared bucket) or switch mid-test (separate buckets).
      const session = current ??
        sessions[0] ?? { id: "default", isAnonymous: true, githubLogin: null };
      return { session, setCookie: undefined, cookies: [] };
    }),
  };
});

/**
 * Pin the rate limiter to its in-process backend.
 *
 * `consumeRateLimit` prefers the database when one is configured, and its
 * counters live for a whole window - so a run that happened to have `.env`
 * loaded would inherit another run's counts and fail intermittently. Mocking
 * the database module to throw forces the local path deterministically, which
 * is also what these tests are actually about: the keying and the limit
 * arithmetic, not the RPC round trip.
 */
vi.mock("@/server/db/supabase", () => ({
  getDb: () => {
    throw new Error("database disabled in the request-pipeline tests");
  },
  requireOk: (value: unknown) => value,
}));

const { apiRoute, assertSameOrigin, readJson, pagination, CSRF_HEADER, MAX_BODY_BYTES } =
  await import("@/server/core/http");
const { AppError } = await import("@/server/core/errors");
const { z } = await import("zod");

const BASE = "http://localhost:8080";

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`${BASE}${path}`, init);
}

/** A request that passes every CSRF gate. */
function sameOrigin(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  headers.set("sec-fetch-site", "same-origin");
  headers.set(CSRF_HEADER, "1");
  return new Request(`${BASE}${path}`, { ...init, headers });
}

/** Invokes a wrapped route the way the framework does. */
async function invoke(
  route: ReturnType<typeof apiRoute>,
  req: Request,
): Promise<{ status: number; headers: Headers; body: string }> {
  const response = await route({ request: req, params: {} });
  return { status: response.status, headers: response.headers, body: await response.text() };
}

beforeEach(() => {
  sessions.length = 0;
  current = null;
  mintFreshSession = false;
  minted = 0;
});

afterEach(() => {
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
describe("CSRF", () => {
  it("rejects a state-changing request with no custom header", async () => {
    const route = apiRoute("test", () => new Response("ok"));
    const { status, body } = await invoke(
      route,
      request("/api/v1/test", { method: "POST", headers: { "sec-fetch-site": "same-origin" } }),
    );
    expect(status).toBe(403);
    expect(JSON.parse(body).error.code).toBe("FORBIDDEN");
  });

  it("rejects a cross-site Sec-Fetch-Site even with the header present", () => {
    expect(() =>
      assertSameOrigin(
        request("/api/v1/test", {
          method: "POST",
          headers: { "sec-fetch-site": "cross-site", [CSRF_HEADER]: "1" },
        }),
      ),
    ).toThrow(/Cross-site/);
  });

  it("allows same-origin and none", () => {
    for (const site of ["same-origin", "none"]) {
      expect(() =>
        assertSameOrigin(
          request("/api/v1/test", {
            method: "POST",
            headers: { "sec-fetch-site": site, [CSRF_HEADER]: "1" },
          }),
        ),
      ).not.toThrow();
    }
  });

  it("rejects an Origin that merely ends with the request host", () => {
    // The bug this pins: a suffix match on a host accepts any origin whose tail
    // happens to line up, so `https://notexample-localhost:8080` used to pass a
    // check meant for `http://localhost:8080`.
    expect(() =>
      assertSameOrigin(
        request("/api/v1/test", {
          method: "POST",
          headers: {
            "sec-fetch-site": "same-origin",
            origin: "https://notexample-localhost:8080",
            [CSRF_HEADER]: "1",
          },
        }),
      ),
    ).toThrow(/not allowed/);
  });

  it("accepts an Origin whose host is exactly the request host", () => {
    expect(() =>
      assertSameOrigin(
        request("/api/v1/test", {
          method: "POST",
          headers: {
            "sec-fetch-site": "same-origin",
            origin: "http://localhost:8080",
            [CSRF_HEADER]: "1",
          },
        }),
      ),
    ).not.toThrow();
  });

  it("rejects an unparseable Origin rather than crashing", () => {
    expect(() =>
      assertSameOrigin(
        request("/api/v1/test", {
          method: "POST",
          headers: { "sec-fetch-site": "same-origin", origin: "null-ish", [CSRF_HEADER]: "1" },
        }),
      ),
    ).toThrow(/not allowed/);
  });

  it("does not apply the CSRF gate to safe methods", async () => {
    const route = apiRoute("test", () => new Response("ok"));
    expect((await invoke(route, request("/api/v1/test"))).status).toBe(200);
  });

  it("enforces the gate before the handler runs", async () => {
    // Ordering matters: a handler must never observe an unverified request.
    let ran = false;
    const route = apiRoute("order", () => {
      ran = true;
      return new Response("ok");
    });
    await invoke(
      route,
      request("/api/v1/order", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }),
    );
    expect(ran).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe("CORS", () => {
  it("grants no CORS headers to an unlisted origin", async () => {
    const route = apiRoute("test", () => new Response("ok"));
    const { headers } = await invoke(
      route,
      request("/api/v1/test", { headers: { origin: "https://evil.example" } }),
    );
    expect(headers.get("access-control-allow-origin")).toBeNull();
    expect(headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("does not preflight an unlisted origin", async () => {
    const route = apiRoute("test", () => new Response("ok"));
    const { status, headers } = await invoke(
      route,
      request("/api/v1/test", { method: "OPTIONS", headers: { origin: "https://evil.example" } }),
    );
    expect(status).toBe(204);
    expect(headers.get("access-control-allow-origin")).toBeNull();
  });

  it("names the CSRF header in an allowed preflight", async () => {
    const route = apiRoute("test", () => new Response("ok"));
    const { headers } = await invoke(
      route,
      request("/api/v1/test", { method: "OPTIONS", headers: { origin: "http://localhost:8080" } }),
    );
    expect(headers.get("access-control-allow-headers")).toContain(CSRF_HEADER);
  });

  it("always varies on Origin so a cache cannot cross-serve", async () => {
    const route = apiRoute("test", () => new Response("ok"));
    const { headers } = await invoke(
      route,
      request("/api/v1/test", { headers: { origin: "https://evil.example" } }),
    );
    expect(headers.get("vary")).toContain("Origin");
  });
});

// ---------------------------------------------------------------------------
describe("rate limiting", () => {
  it("exhausts a shared bucket and then reports Retry-After", async () => {
    sessions.push({ id: "shared", isAnonymous: true, githubLogin: null });
    const route = apiRoute("limited", () => new Response("ok"), { rateLimitPerMinute: 3 });

    const statuses: number[] = [];
    let retryAfter = "";
    for (let i = 0; i < 5; i += 1) {
      const result = await invoke(route, request("/api/v1/limited"));
      statuses.push(result.status);
      if (result.status === 429) retryAfter = result.headers.get("retry-after") ?? "";
    }

    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(Number(retryAfter)).toBeGreaterThan(0);
    expect(Number(retryAfter)).toBeLessThanOrEqual(60);
  });

  it("stops calling the handler once the bucket is spent", async () => {
    sessions.push({ id: "shared", isAnonymous: true, githubLogin: null });
    let calls = 0;
    const route = apiRoute(
      "work",
      () => {
        calls += 1;
        return new Response("ok");
      },
      { rateLimitPerMinute: 2 },
    );

    for (let i = 0; i < 5; i += 1) await invoke(route, request("/api/v1/work"));
    expect(calls).toBe(2);
  });

  it("gives separate sessions separate budgets", async () => {
    const route = apiRoute("per-session", () => new Response("ok"), { rateLimitPerMinute: 1 });

    current = { id: "alice", isAnonymous: true, githubLogin: null };
    const first = await invoke(route, request("/api/v1/per-session"));
    const sameAgain = await invoke(route, request("/api/v1/per-session"));

    current = { id: "bob", isAnonymous: true, githubLogin: null };
    const otherSession = await invoke(route, request("/api/v1/per-session"));

    expect(first.status).toBe(200);
    expect(sameAgain.status).toBe(429);
    expect(otherSession.status).toBe(200);
  });

  it("does not let a rotated X-Forwarded-For mint a new bucket", async () => {
    // The client address is part of the key, so a caller able to choose it
    // could otherwise sidestep the limit entirely by varying the header.
    sessions.push({ id: "rotator", isAnonymous: true, githubLogin: null });
    const route = apiRoute("rotate", () => new Response("ok"), { rateLimitPerMinute: 2 });

    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const result = await invoke(
        route,
        request("/api/v1/rotate", { headers: { "x-forwarded-for": `10.0.0.${i}` } }),
      );
      statuses.push(result.status);
    }

    expect(statuses).toEqual([200, 200, 429, 429]);
  });

  it("does not let a cookie-less caller mint a fresh bucket per request", async () => {
    // `ensureSession` returns a new session id and a Set-Cookie on every call
    // when no cookie is presented. Keying the bucket on that id would give the
    // caller an unlimited number of fresh budgets simply by dropping cookies.
    mintFreshSession = true;
    const route = apiRoute("cookie-less", () => new Response("ok"), {
      rateLimitPerMinute: 2,
    });

    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const result = await invoke(route, request("/api/v1/cookie-less"));
      statuses.push(result.status);
    }

    expect(minted).toBe(4);
    expect(statuses).toEqual([200, 200, 429, 429]);
  });

  it("keeps separate routes on separate budgets", async () => {
    sessions.push({ id: "shared", isAnonymous: true, githubLogin: null });
    const a = apiRoute("route-a", () => new Response("ok"), { rateLimitPerMinute: 1 });
    const b = apiRoute("route-b", () => new Response("ok"), { rateLimitPerMinute: 1 });

    expect((await invoke(a, request("/api/v1/a"))).status).toBe(200);
    expect((await invoke(a, request("/api/v1/a"))).status).toBe(429);
    expect((await invoke(b, request("/api/v1/b"))).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
describe("body handling", () => {
  const schema = z.object({ name: z.string().min(1) });
  const route = apiRoute("echo", async ({ request: req }) => {
    const { ok } = await import("@/server/core/http");
    return ok(await readJson(req, schema));
  });

  it("rejects a declared body over the cap before reading it", async () => {
    const { status } = await invoke(
      route,
      sameOrigin("/api/v1/echo", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(MAX_BODY_BYTES + 1),
        },
        body: "{}",
      }),
    );
    expect(status).toBe(413);
  });

  it("rejects an oversized body that lied about content-length", async () => {
    const { status } = await invoke(
      route,
      sameOrigin("/api/v1/echo", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "10" },
        body: JSON.stringify({ name: "x".repeat(MAX_BODY_BYTES + 100) }),
      }),
    );
    expect(status).toBe(413);
  });

  it("rejects malformed JSON with a clean envelope", async () => {
    const { status, body } = await invoke(
      route,
      sameOrigin("/api/v1/echo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
    );
    expect(status).toBe(400);
    expect(JSON.parse(body).error.code).toBe("BAD_REQUEST");
  });

  it("never echoes the submitted value in a validation failure", async () => {
    const { status, body } = await invoke(
      route,
      sameOrigin("/api/v1/echo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "" }),
      }),
    );
    expect(status).toBe(422);
    // The envelope carries a code and a field path, never the payload.
    expect(body).not.toContain("stack");
    expect(body).not.toContain("issues");
    expect(JSON.parse(body).error.logReason).toBeUndefined();
  });

  it("round-trips a valid body", async () => {
    const { status, body } = await invoke(
      route,
      sameOrigin("/api/v1/echo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "ok" }),
      }),
    );
    expect(status).toBe(200);
    expect(JSON.parse(body)).toEqual({ name: "ok" });
  });
});

// ---------------------------------------------------------------------------
describe("error boundary", () => {
  it("passes an AppError through with its documented status", async () => {
    const route = apiRoute("boom", () => {
      throw new AppError("RATE_LIMITED", { message: "Slow down.", retryAfterSeconds: 30 });
    });
    const { status, headers, body } = await invoke(route, request("/api/v1/boom"));
    expect(status).toBe(429);
    expect(JSON.parse(body).error.code).toBe("RATE_LIMITED");
    expect(headers.get("retry-after")).toBe("30");
  });

  it("hides an unexpected exception behind a generic message", async () => {
    const route = apiRoute("crash", () => {
      throw new Error("postgres://user:hunter2@db/internal failed");
    });
    const { status, body } = await invoke(route, request("/api/v1/crash"));
    expect(status).toBe(500);
    expect(body).not.toContain("hunter2");
    expect(body).not.toContain("postgres://");
  });

  it("never leaks a stack trace", async () => {
    const route = apiRoute("crash", () => {
      throw new Error("boom");
    });
    const { body } = await invoke(route, request("/api/v1/crash"));
    expect(body).not.toMatch(/\bat\s+\w+\s+\(/);
  });

  it("always returns the documented envelope shape", async () => {
    const route = apiRoute("shape", () => {
      throw new Error("nope");
    });
    const { body } = await invoke(route, request("/api/v1/shape"));
    const parsed = JSON.parse(body);
    expect(Object.keys(parsed)).toEqual(["error"]);
    expect(Object.keys(parsed.error).sort()).toEqual(["code", "message", "request_id"]);
  });
});

// ---------------------------------------------------------------------------
describe("response headers", () => {
  it("sets the correlation id and hardening headers", async () => {
    const route = apiRoute("hdr", () => new Response("ok"));
    const { headers } = await invoke(route, request("/api/v1/hdr"));
    expect(headers.get("x-request-id")).toBeTruthy();
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("cache-control")).toBe("no-store");
  });

  it("carries the correlation id onto failures too", async () => {
    const route = apiRoute("hdr", () => {
      throw new Error("nope");
    });
    const { headers, body } = await invoke(route, request("/api/v1/hdr"));
    expect(headers.get("x-request-id")).toBeTruthy();
    expect(JSON.parse(body).error.request_id).toBe(headers.get("x-request-id"));
  });

  it("accepts a well-formed caller-supplied request id", async () => {
    const route = apiRoute("hdr", () => new Response("ok"));
    const { headers } = await invoke(
      route,
      request("/api/v1/hdr", { headers: { "x-request-id": "trace-abc123" } }),
    );
    expect(headers.get("x-request-id")).toBe("trace-abc123");
  });

  it("replaces a malformed caller-supplied request id", async () => {
    // Anything that is not [A-Za-z0-9._-]{8,128} is discarded and replaced, so
    // a caller cannot inject header syntax or a lookup key into the logs.
    const route = apiRoute("hdr", () => new Response("ok"));
    const { headers } = await invoke(
      route,
      request("/api/v1/hdr", { headers: { "x-request-id": "short" } }),
    );
    expect(headers.get("x-request-id")).not.toBe("short");
    expect(headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});

// ---------------------------------------------------------------------------
describe("GitHub authentication guard", () => {
  it("rejects an anonymous session with 401 when requireGitHub is true", async () => {
    current = { id: "anon", isAnonymous: true, githubLogin: null };
    const route = apiRoute("protected", () => new Response("ok"), { requireGitHub: true });
    const { status, body } = await invoke(route, request("/api/v1/protected"));
    expect(status).toBe(401);
    expect(JSON.parse(body).error.code).toBe("UNAUTHORIZED");
  });

  it("permits an authenticated GitHub session when requireGitHub is true", async () => {
    current = { id: "user", isAnonymous: false, githubLogin: "octocat" };
    const route = apiRoute("protected", () => new Response("ok"), { requireGitHub: true });
    const { status, body } = await invoke(route, request("/api/v1/protected"));
    expect(status).toBe(200);
    expect(body).toBe("ok");
  });

  it("throws INTERNAL_ERROR when requireGitHub is combined with requiresSession: false", async () => {
    const route = apiRoute("bad-combo", () => new Response("ok"), {
      requireGitHub: true,
      requiresSession: false,
    });
    const { status, body } = await invoke(route, request("/api/v1/bad-combo"));
    expect(status).toBe(500);
    expect(JSON.parse(body).error.code).toBe("INTERNAL_ERROR");
  });

  it("attaches cookies added by the handler to the response", async () => {
    const route = apiRoute("cookie-setter", ({ cookies }) => {
      cookies.push("custom_cookie=value123; Path=/; HttpOnly");
      return new Response("ok");
    });
    const { headers } = await invoke(route, request("/api/v1/cookie-setter"));
    expect(headers.get("set-cookie")).toContain("custom_cookie=value123");
  });
});

// ---------------------------------------------------------------------------
describe("helpers", () => {
  it("treats an empty body as an empty object", async () => {
    const parsed = await readJson(request("/api/v1/x", { method: "POST" }), z.object({}));
    expect(parsed).toEqual({});
  });

  it("clamps pagination rather than trusting the query string", () => {
    expect(pagination(new URL("http://x/?limit=-5&offset=-9"))).toEqual({ limit: 1, offset: 0 });
    expect(pagination(new URL("http://x/?limit=99999"))).toEqual({ limit: 100, offset: 0 });
    expect(pagination(new URL("http://x/?limit=abc"))).toEqual({ limit: 25, offset: 0 });
    expect(pagination(new URL("http://x/"))).toEqual({ limit: 25, offset: 0 });
  });
});
