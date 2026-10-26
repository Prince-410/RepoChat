// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetEnvCache, setRuntimeEnv } from "@/server/config/env";

const SECRET = "internal-tick-secret-12345678901234567890";
const tickOnceMock = vi.fn();

vi.mock("@/server/workers/runner", () => ({
  tickOnce: () => tickOnceMock(),
}));

// Route imports
const { Route } = await import("@/routes/api/v1/internal/jobs/tick");
type RouteHandler = (input: {
  request: Request;
  params: Record<string, string>;
}) => Promise<Response>;
const serverHandlers = Route.options.server!.handlers as Record<string, RouteHandler>;
const postHandler = serverHandlers["POST"]!;

beforeEach(() => {
  setRuntimeEnv({});
  process.env["INTERNAL_JOB_TICK_SECRET"] = SECRET;
  resetEnvCache();
  tickOnceMock.mockReset();
  tickOnceMock.mockResolvedValue({ claimed: 0, succeeded: 0, failed: 0 });
});

afterEach(() => {
  delete process.env["INTERNAL_JOB_TICK_SECRET"];
  resetEnvCache();
  setRuntimeEnv({});
});

describe("POST /api/v1/internal/jobs/tick", () => {
  it("rejects when no secret is provided (missing header and body)", async () => {
    const req = new Request("http://localhost/api/v1/internal/jobs/tick", {
      method: "POST",
    });

    const res = await postHandler({ request: req, params: {} });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("rejects when an incorrect secret is provided in Bearer header", async () => {
    const req = new Request("http://localhost/api/v1/internal/jobs/tick", {
      method: "POST",
      headers: {
        authorization: "Bearer wrong-secret",
      },
    });

    const res = await postHandler({ request: req, params: {} });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("accepts a valid Bearer token without CSRF header (skipCsrf: true)", async () => {
    tickOnceMock.mockResolvedValue({ claimed: 2, succeeded: 2, failed: 0 });

    const req = new Request("http://localhost/api/v1/internal/jobs/tick", {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
      },
    });

    const res = await postHandler({ request: req, params: {} });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ claimed: 2, succeeded: 2, failed: 0 });
    expect(tickOnceMock).toHaveBeenCalledTimes(1);
  });

  it("accepts a valid secret in JSON body", async () => {
    tickOnceMock.mockResolvedValue({ claimed: 1, succeeded: 1, failed: 0 });

    const req = new Request("http://localhost/api/v1/internal/jobs/tick", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({ secret: SECRET }),
    });

    const res = await postHandler({ request: req, params: {} });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ claimed: 1, succeeded: 1, failed: 0 });
  });

  it("fails closed when INTERNAL_JOB_TICK_SECRET is not configured on server", async () => {
    delete process.env["INTERNAL_JOB_TICK_SECRET"];
    resetEnvCache();

    const req = new Request("http://localhost/api/v1/internal/jobs/tick", {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
      },
    });

    const res = await postHandler({ request: req, params: {} });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("CONFIG_INVALID");
  });
});
