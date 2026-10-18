import { describe, expect, it } from "vitest";

import { AppError, errorResponse, isAppError, jsonResponse } from "./errors";

describe("AppError", () => {
  it("maps transport codes to the documented status", () => {
    expect(new AppError("BAD_REQUEST").status).toBe(400);
    expect(new AppError("VALIDATION_FAILED").status).toBe(422);
    expect(new AppError("FORBIDDEN").status).toBe(403);
    expect(new AppError("NOT_FOUND").status).toBe(404);
    expect(new AppError("RATE_LIMITED").status).toBe(429);
    expect(new AppError("PAYLOAD_TOO_LARGE").status).toBe(413);
  });

  it("maps provider codes to a gateway-style status", () => {
    expect(new AppError("PROVIDER_ERROR").status).toBe(502);
    expect(new AppError("PROVIDER_TIMEOUT").status).toBe(504);
    expect(new AppError("PROVIDER_UNAVAILABLE").status).toBe(503);
  });

  it("maps domain codes to a conflict or not-found status", () => {
    expect(new AppError("REPOSITORY_NOT_INDEXED").status).toBe(409);
    expect(new AppError("JOB_NOT_FOUND").status).toBe(404);
    expect(new AppError("ACTION_NOT_SUPPORTED").status).toBe(400);
  });

  it("uses a safe default message that carries no internal detail", () => {
    const error = new AppError("INTERNAL_ERROR", {
      logReason: "connection string postgres://user:hunter2@db failed",
    });

    expect(error.message).toBe("Something went wrong while handling the request.");
    expect(error.message).not.toContain("hunter2");
  });

  it("keeps the log reason out of the user-facing message", () => {
    const error = new AppError("INTERNAL_ERROR", {
      message: "Could not load the repository.",
      logReason: "select failed: relation code_chunks does not exist",
    });

    expect(error.message).toBe("Could not load the repository.");
    expect(error.message).not.toContain("code_chunks");
    expect(error.logReason).toContain("code_chunks");
  });

  it("is identified by isAppError", () => {
    expect(isAppError(new AppError("NOT_FOUND"))).toBe(true);
    expect(isAppError(new Error("plain"))).toBe(false);
    expect(isAppError("string")).toBe(false);
  });
});

describe("errorResponse", () => {
  it("emits exactly the documented error envelope", async () => {
    const response = errorResponse(new AppError("REPOSITORY_NOT_INDEXED"), "req-123");
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(409);
    expect(body).toEqual({
      error: {
        code: "REPOSITORY_NOT_INDEXED",
        message: "This repository has not been indexed yet.",
        request_id: "req-123",
      },
    });
    expect(Object.keys(body["error"] as object).sort()).toEqual(["code", "message", "request_id"]);
  });

  it("sets Retry-After only when the error carries a retry hint", async () => {
    const withRetry = errorResponse(new AppError("RATE_LIMITED", { retryAfterSeconds: 30 }), "r");
    const withoutRetry = errorResponse(new AppError("BAD_REQUEST"), "r");

    expect(withRetry.headers.get("retry-after")).toBe("30");
    expect(withoutRetry.headers.get("retry-after")).toBeNull();
  });

  it("never caches an error response", () => {
    expect(errorResponse(new AppError("INTERNAL_ERROR"), "r").headers.get("cache-control")).toBe(
      "no-store",
    );
  });
});

describe("jsonResponse", () => {
  it("sets json content type, no-store and echoes the request id", () => {
    const response = jsonResponse({ ok: true }, { requestId: "abc" });

    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toBe("abc");
  });

  it("omits the request id header when not supplied", () => {
    expect(jsonResponse({ ok: true }).headers.get("x-request-id")).toBeNull();
  });
});
