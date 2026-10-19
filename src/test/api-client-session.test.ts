// @vitest-environment node

/**
 * Session bootstrap.
 *
 * The bug this exists to prevent was invisible from the outside: a first-time
 * visitor fired several API calls at once, before the browser held a session
 * cookie. The server mints a session per cookie-less request, so each response
 * carried a different `Set-Cookie` and the browser kept only the last one. The
 * demo repository got created under a session that no longer existed, and then
 * every read of it returned 404 - a page that looked broken for no visible
 * reason.
 *
 * These tests assert the invariant rather than the symptom: concurrent calls
 * must produce exactly one session-creating request.
 */

import { describe, expect, it } from "vitest";

import { ApiClient } from "@/lib/api/client";

interface Call {
  path: string;
  method: string;
}

/**
 * A stand-in for the browser, not just for `fetch`.
 *
 * It keeps a cookie jar, because the whole bug is about cookies: without one
 * every request looks cookie-less and every test would "fail" in a way that
 * proves nothing. `sessionsCreated` counts distinct sessions the way the server
 * would - a request arriving with no cookie mints a new one.
 */
function fakeFetch() {
  const calls: Call[] = [];
  const jar = new Map<string, string>();
  let sessionsCreated = 0;

  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const path = url.replace("https://api.test", "");
    calls.push({ path, method: init?.method ?? "GET" });

    const headers = new Headers(init?.headers);
    if (jar.size > 0) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const sent = headers.get("cookie");

    if (!sent) sessionsCreated += 1;

    const response = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

    // The session endpoint is the only thing that hands out a cookie.
    if (path === "/api/v1/session") jar.set("repochat_session", `sid-${sessionsCreated}`);

    return response;
  }) as typeof fetch;

  return { fetcher, calls, stats: () => sessionsCreated };
}

const BASE = "https://api.test";

describe("session bootstrap", () => {
  it("establishes a session before any data-creating request", async () => {
    const { fetcher, calls } = fakeFetch();
    const api = new ApiClient({ baseUrl: BASE, fetcher });

    await api.repositories.addDemo();

    expect(calls[0]?.path).toBe("/api/v1/session");
    expect(calls[1]?.path).toBe("/api/v1/repositories/demo");
  });

  it("collapses a concurrent fan-out into one session", async () => {
    // The exact shape that broke: a page loading data fires several calls at
    // once on a cold cookie. Every one of them must not mint a session.
    const { fetcher, stats } = fakeFetch();
    const api = new ApiClient({ baseUrl: BASE, fetcher });

    await Promise.all([
      api.repositories.list(),
      api.github.status(),
      api.chats.list(),
      api.repositories.addDemo(),
    ]);

    expect(stats()).toBe(1);
  });

  it("does not bootstrap again once a session exists", async () => {
    const { fetcher, calls } = fakeFetch();
    const api = new ApiClient({ baseUrl: BASE, fetcher });

    await api.repositories.list();
    const afterFirst = calls.length;
    await api.repositories.list();
    await api.chats.list();

    const bootstraps = calls.filter((c) => c.path === "/api/v1/session").length;
    expect(bootstraps).toBe(1);
    expect(calls.length).toBe(afterFirst + 2);
  });

  it("boots the session before a stream, which also creates data", async () => {
    const { fetcher, calls, stats } = fakeFetch();
    const api = new ApiClient({ baseUrl: BASE, fetcher });

    // A stream that returns no body still has to get past the bootstrap first.
    await api.ask
      .stream({ chat_id: "c", repository_id: "r", question: "q" }, { onEvent: () => undefined })
      .catch(() => undefined);

    expect(calls[0]?.path).toBe("/api/v1/session");
    expect(stats()).toBe(1);
  });

  it("re-bootstraps after an explicit reset", async () => {
    const { fetcher, calls } = fakeFetch();
    const api = new ApiClient({ baseUrl: BASE, fetcher });

    await api.repositories.list();
    api.resetSession();
    await api.repositories.list();

    expect(calls.filter((c) => c.path === "/api/v1/session")).toHaveLength(2);
  });

  it("still issues the request when the bootstrap cannot complete", async () => {
    // Failing open matters more than the race: a page that cannot recover
    // because a bootstrap call failed is strictly worse than the old behaviour.
    let bootstraps = 0;
    const fetcher = (async (input: RequestInfo | URL) => {
      const path = String(input).replace(BASE, "");
      if (path === "/api/v1/session") {
        bootstraps += 1;
        throw new Error("network down");
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const api = new ApiClient({ baseUrl: BASE, fetcher });
    const result = await api.repositories.list();

    expect(bootstraps).toBe(1);
    expect(result).toEqual({ ok: true });
  });
});
