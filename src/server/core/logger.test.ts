// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetEnvCache, setRuntimeEnv } from "../config/env";
import { REDACTED, logger, redact, redactString } from "./logger";

beforeEach(() => {
  setRuntimeEnv({});
  process.env["LOG_LEVEL"] = "DEBUG";
  resetEnvCache();
  vi.restoreAllMocks();
});

afterEach(() => {
  delete process.env["LOG_LEVEL"];
  resetEnvCache();
  setRuntimeEnv({});
});

// secret-scan: allow - synthetic redaction fixtures, not credentials
// The redactor cannot be tested without strings shaped like the things it
// redacts. These are alphabet sequences, deliberately not real tokens.
describe("redactString", () => {
  it("removes a GitHub token of any flavour", () => {
    expect(redactString("token is ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toContain(REDACTED);
    expect(redactString("fine-grained github_pat_11ABCDE0abcdefghijklmnop")).toContain(REDACTED);
  });

  it("removes an OpenAI-style key", () => {
    expect(redactString("using sk-abcdefghijklmnopqrstuvwx now")).toContain(REDACTED);
  });

  it("removes a bearer header value", () => {
    expect(redactString("Authorization: Bearer abcdefghijklmnop.qrstuv")).not.toContain(
      "abcdefghijklmnop",
    );
  });

  it("removes credentials that appear in a query string", () => {
    const redacted = redactString("https://api.example.com/x?access_token=sekret-value&a=1");
    expect(redacted).not.toContain("sekret-value");
    expect(redacted).toContain("a=1");
  });

  it("leaves ordinary code identifiers untouched", () => {
    const source = "const response = await fetch(url, { method: 'GET' });";
    expect(redactString(source)).toBe(source);
  });
});

describe("redact", () => {
  it("replaces the value of any key that names a credential", () => {
    const redacted = redact({
      accessToken: "ghp_secret",
      apiKey: "sk-secret",
      clientSecret: "s3cret",
      password: "hunter2",
      authorization: "Bearer x",
      refresh_token: "r",
    }) as Record<string, unknown>;

    for (const value of Object.values(redacted)) expect(value).toBe(REDACTED);
  });

  it("keeps identifier keys so authorization decisions can be traced", () => {
    const redacted = redact({
      sessionId: "11111111-1111-1111-1111-111111111111",
      repositoryId: "22222222-2222-2222-2222-222222222222",
      requestId: "req-1",
      jobId: "job-1",
    }) as Record<string, unknown>;

    expect(redacted["sessionId"]).toBe("11111111-1111-1111-1111-111111111111");
    expect(redacted["repositoryId"]).toBe("22222222-2222-2222-2222-222222222222");
  });

  it("redacts nested structures", () => {
    const redacted = redact({
      outer: { inner: { apiKey: "sk-deep" } },
    }) as { outer: { inner: { apiKey: string } } };

    expect(redacted.outer.inner.apiKey).toBe(REDACTED);
  });

  it("truncates an oversized value so source code cannot flood the logs", () => {
    const huge = "a".repeat(5000);
    const redacted = redact({ body: huge }) as { body: string };

    expect(redacted.body.length).toBeLessThan(2100);
    expect(redacted.body).toContain("truncated");
  });

  it("does not truncate a value that is within the limit", () => {
    const exact = "a".repeat(2000);
    expect((redact({ body: exact }) as { body: string }).body).toBe(exact);
  });

  it("summarises an Error without its stack", () => {
    const redacted = redact(new Error("boom")) as Record<string, unknown>;

    expect(redacted["name"]).toBe("Error");
    expect(redacted["message"]).toBe("boom");
    expect(redacted["stack"]).toBeUndefined();
  });

  it("stops recursing past the depth limit", () => {
    let deep: Record<string, unknown> = { secretValue: "leaf" };
    for (let i = 0; i < 10; i += 1) deep = { nested: deep };

    expect(() => JSON.stringify(redact(deep))).not.toThrow();
    expect(JSON.stringify(redact(deep))).toContain("[object]");
  });

  it("passes primitives through untouched", () => {
    expect(redact(42)).toBe(42);
    expect(redact(true)).toBe(true);
    expect(redact(null)).toBeNull();
    expect(redact(undefined)).toBeUndefined();
  });
});

describe("logger", () => {
  it("emits one JSON line per record", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    logger.info("indexing.started", { repositoryId: "repo-1", stage: "fetch" });

    expect(spy).toHaveBeenCalledTimes(1);
    const record = JSON.parse(String(spy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(record["level"]).toBe("INFO");
    expect(record["message"]).toBe("indexing.started");
    expect(record["repositoryId"]).toBe("repo-1");
    expect(record["stage"]).toBe("fetch");
    expect(typeof record["ts"]).toBe("string");
  });

  it("honours the configured level threshold", () => {
    process.env["LOG_LEVEL"] = "ERROR";
    resetEnvCache();
    const info = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    logger.info("ignored");
    logger.error("kept");

    expect(info).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("still logs when configuration is invalid rather than losing the diagnostic", () => {
    process.env["MAX_FILE_BYTES"] = "not-a-number";
    resetEnvCache();
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    logger.error("config.broken");

    expect(spy).toHaveBeenCalledTimes(1);
  });
});
