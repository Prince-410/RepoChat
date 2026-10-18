// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { resetEnvCache, setRuntimeEnv } from "../config/env";
import { AppError } from "./errors";
import {
  CSRF_HEADER,
  MAX_BODY_BYTES,
  apiRoute,
  assertSameOrigin,
  pagination,
  queryParam,
  readJson,
} from "./http";

const ORIGIN = "http://localhost:8080";

beforeEach(() => {
  setRuntimeEnv({});
  process.env["FRONTEND_ORIGIN"] = ORIGIN;
  process.env["RATE_LIMIT_PER_MINUTE"] = "1000";
  resetEnvCache();
  vi.restoreAllMocks();
});

afterEach(() => {
  delete process.env["FRONTEND_ORIGIN"];
  delete process.env["RATE_LIMIT_PER_MINUTE"];
  resetEnvCache();
  setRuntimeEnv({});
  vi.unstubAllGlobals();
});

function sameOriginRequest(url: string, init: RequestInit = {}): Request {
  return new Request(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      [CSRF_HEADER]: "1",
      "sec-fetch-site": "same-origin",
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

describe("assertSameOrigin", () => {
  it("accepts a same-origin request with the CSRF header", () => {
    expect(() =>
      assertSameOrigin(sameOriginRequest("http://localhost:8080/api/v1/chats")),
    ).not.toThrow();
  });

  it("rejects a cross-site fetch", () => {
    const request = new Request("http://localhost:8080/api/v1/chats", {
      method: "POST",
      headers: { [CSRF_HEADER]: "1", "sec-fetch-site": "cross-site" },
    });
    expect(() => assertSameOrigin(request)).toThrow(AppError);
  });

  it("rejects a request whose Origin is not in the allowlist", () => {
    const request = new Request("http://localhost:8080/api/v1/chats", {
      method: "POST",
      headers: { [CSRF_HEADER]: "1", origin: "https://evil.example" },
    });
    expect(() => assertSameOrigin(request)).toThrow(/not allowed/);
  });

  it("accepts an allowlisted origin", () => {
    const request = new Request("http://localhost:8080/api/v1/chats", {
      method: "POST",
      headers: { [CSRF_HEADER]: "1", origin: ORIGIN },
    });
    expect(() => assertSameOrigin(request)).not.toThrow();
  });

  it("rejects a request with no CSRF header even when same-origin", () => {
    const request = new Request("http://localhost:8080/api/v1/chats", {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(() => assertSameOrigin(request)).toThrow(new RegExp(CSRF_HEADER));
  });
});

describe("readJson", () => {
  const schema = z.object({ name: z.string().min(1), count: z.number().int().optional() });

  it("parses a valid body", async () => {
    const request = sameOriginRequest("http://localhost:8080/x", {
      method: "POST",
      body: JSON.stringify({ name: "repo", count: 2 }),
    });
    expect(await readJson(request, schema)).toEqual({ name: "repo", count: 2 });
  });

  it("rejects malformed JSON", async () => {
    const request = sameOriginRequest("http://localhost:8080/x", {
      method: "POST",
      body: "{not json",
    });
    await expect(readJson(request, schema)).rejects.toThrow(/valid JSON/);
  });

  it("rejects a schema violation without echoing the body", async () => {
    const request = sameOriginRequest("http://localhost:8080/x", {
      method: "POST",
      body: JSON.stringify({ name: "" }),
    });
    await expect(readJson(request, schema)).rejects.toThrow(/validation/);
  });

  it("rejects an oversized declared content-length", async () => {
    const request = sameOriginRequest("http://localhost:8080/x", {
      method: "POST",
      body: "{}",
      headers: { "content-length": String(MAX_BODY_BYTES + 1) },
    });
    await expect(readJson(request, schema)).rejects.toThrow(/too large/);
  });

  it("rejects an oversized body even without a content-length header", async () => {
    const request = sameOriginRequest("http://localhost:8080/x", {
      method: "POST",
      body: JSON.stringify({ name: "a".repeat(MAX_BODY_BYTES + 10) }),
      headers: { "content-length": "" },
    });
    await expect(readJson(request, schema)).rejects.toThrow(/too large/);
  });

  it("treats an empty body as an empty object", async () => {
    const empty = z.object({});
    const request = sameOriginRequest("http://localhost:8080/x", { method: "POST", body: "" });
    expect(await readJson(request, empty)).toEqual({});
  });
});

describe("query helpers", () => {
  it("returns undefined for an absent or empty parameter", () => {
    const url = new URL("http://x/?a=&b=2");
    expect(queryParam(url, "a")).toBeUndefined();
    expect(queryParam(url, "missing")).toBeUndefined();
    expect(queryParam(url, "b")).toBe("2");
  });

  it("clamps pagination to sane bounds", () => {
    expect(pagination(new URL("http://x/"))).toEqual({ limit: 25, offset: 0 });
    expect(pagination(new URL("http://x/?limit=10&offset=5"))).toEqual({ limit: 10, offset: 5 });
    expect(pagination(new URL("http://x/?limit=99999")).limit).toBe(100);
    expect(pagination(new URL("http://x/?limit=-4")).limit).toBe(1);
    expect(pagination(new URL("http://x/?offset=-10")).offset).toBe(0);
    expect(pagination(new URL("http://x/?limit=abc")).limit).toBe(25);
  });
});

describe("apiRoute", () => {
  // The database is not configured in unit tests, so these exercise the
  // wrapper's behaviour around a handler rather than the handler's persistence.
  const handler = apiRoute(
    "/test/echo",
    async ({ requestId, url }) =>
      new Response(JSON.stringify({ requestId, path: url.pathname }), {
        headers: { "content-type": "application/json" },
      }),
    { requiresSession: false },
  );

  it("passes through the handler response and adds a request id", async () => {
    const response = await handler({
      request: new Request("http://localhost:8080/test/echo"),
      params: {},
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("honours an inbound x-request-id so a client trace is preserved", async () => {
    const response = await handler({
      request: new Request("http://localhost:8080/test/echo", {
        headers: { "x-request-id": "client-trace-1234" },
      }),
      params: {},
    });

    expect(response.headers.get("x-request-id")).toBe("client-trace-1234");
  });

  it("ignores a malformed inbound request id rather than reflecting it", async () => {
    const response = await handler({
      request: new Request("http://localhost:8080/test/echo", {
        headers: { "x-request-id": "bad id with spaces and <script>" },
      }),
      params: {},
    });

    expect(response.headers.get("x-request-id")).not.toContain("<script>");
  });

  it("answers a preflight for an allowlisted origin without calling the handler", async () => {
    const spy = vi.fn();
    const guarded = apiRoute("/test/guarded", spy, { requiresSession: false });

    const response = await guarded({
      request: new Request("http://localhost:8080/test/guarded", {
        method: "OPTIONS",
        headers: { origin: ORIGIN },
      }),
      params: {},
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(spy).not.toHaveBeenCalled();
  });

  it("does not echo an origin that is not allowlisted", async () => {
    const response = await handler({
      request: new Request("http://localhost:8080/test/echo", {
        headers: { origin: "https://evil.example" },
      }),
      params: {},
    });

    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("converts a thrown AppError into the documented envelope", async () => {
    const failing = apiRoute(
      "/test/fail",
      () => {
        throw new AppError("REPOSITORY_NOT_INDEXED");
      },
      { requiresSession: false },
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await failing({
      request: new Request("http://localhost:8080/test/fail"),
      params: {},
    });
    const body = (await response.json()) as { error: { code: string; request_id: string } };

    expect(response.status).toBe(409);
    expect(body.error.code).toBe("REPOSITORY_NOT_INDEXED");
    expect(body.error.request_id).toBe(response.headers.get("x-request-id"));
  });

  it("never leaks an unexpected exception message to the client", async () => {
    const exploding = apiRoute(
      "/test/boom",
      () => {
        throw new Error("connection to postgres://user:hunter2@db.internal failed");
      },
      { requiresSession: false },
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await exploding({
      request: new Request("http://localhost:8080/test/boom"),
      params: {},
    });
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("db.internal");
  });

  it("returns a JSON envelope, not an HTML crash page, when the server config is broken", async () => {
    // Regression: CORS and logging read configuration on the response path
    // outside the error boundary, so a ConfigError used to escape and replace
    // the clean JSON error with an HTML 500.
    process.env["MAX_FILE_BYTES"] = "not-a-number";
    resetEnvCache();

    const failing = apiRoute(
      "/test/misconfigured",
      () => {
        throw new Error("handler reached with broken config");
      },
      { requiresSession: false },
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await failing({
      request: new Request("http://localhost:8080/test/misconfigured", {
        headers: { origin: ORIGIN },
      }),
      params: {},
    });
    const text = await response.text();

    expect(response.headers.get("content-type")).toContain("application/json");
    expect(text).toContain('"code"');
    expect(text).not.toContain("<!doctype");
  });

  it("still answers a preflight when the server config is broken", async () => {
    process.env["MAX_FILE_BYTES"] = "not-a-number";
    resetEnvCache();

    const guarded = apiRoute("/test/preflight", () => new Response("no"), {
      requiresSession: false,
    });
    const response = await guarded({
      request: new Request("http://localhost:8080/test/preflight", {
        method: "OPTIONS",
        headers: { origin: ORIGIN },
      }),
      params: {},
    });

    expect(response.status).toBe(204);
  });
});
