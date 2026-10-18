// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  clearRuntimeEnv,
  ConfigError,
  describeReadiness,
  getServerEnv,
  resetEnvCache,
  setRuntimeEnv,
} from "./env";

const KEYS = [
  "APP_ENV",
  "LOG_LEVEL",
  "FRONTEND_ORIGIN",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SESSION_SECRET",
  "TOKEN_ENCRYPTION_KEY",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_WEBHOOK_SECRET",
  "GITHUB_DEMO_REPO",
  "LLM_BASE_URL",
  "LLM_API_KEY",
  "LLM_MODEL",
  "EMBEDDING_BASE_URL",
  "EMBEDDING_API_KEY",
  "EMBEDDING_MODEL",
  "EMBEDDING_DIMENSIONS",
  "EMBEDDING_VERSION",
  "MAX_REPOSITORY_FILES",
  "MAX_FILE_BYTES",
  "MAX_CHUNK_LINES",
  "MAX_CHUNK_BYTES",
  "MAX_REPOSITORY_BYTES",
  "MAX_QUESTION_CHARS",
  "RATE_LIMIT_PER_MINUTE",
  "RATE_LIMIT_ASK_PER_MINUTE",
  "INDEX_WORKER_ENABLED",
  "INDEX_WORKER_INTERVAL_MS",
  "INDEX_WORKER_CONCURRENCY",
  "INTERNAL_JOB_TICK_SECRET",
];

let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = {};
  for (const key of KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  resetEnvCache();
  clearRuntimeEnv();
});

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  resetEnvCache();
  clearRuntimeEnv();
});

describe("getServerEnv", () => {
  it("applies documented defaults when nothing is configured", () => {
    const env = getServerEnv();

    expect(env.APP_ENV).toBe("development");
    expect(env.LOG_LEVEL).toBe("INFO");
    expect(env.LLM_BASE_URL).toBe("https://api.openai.com/v1");
    expect(env.LLM_MODEL).toBe("gpt-4o-mini");
    expect(env.EMBEDDING_DIMENSIONS).toBe(1536);
    expect(env.MAX_REPOSITORY_FILES).toBe(4000);
    expect(env.INDEX_WORKER_ENABLED).toBe(true);
  });

  it("caches until reset so a request does not re-parse on every call", () => {
    process.env["LLM_MODEL"] = "first";
    expect(getServerEnv().LLM_MODEL).toBe("first");

    process.env["LLM_MODEL"] = "second";
    expect(getServerEnv().LLM_MODEL).toBe("first");

    resetEnvCache();
    expect(getServerEnv().LLM_MODEL).toBe("second");
  });

  it("rejects a malformed value with a message naming the variable but not its value", () => {
    process.env["SUPABASE_URL"] = "not-a-url";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "super-secret-value-that-must-not-leak";

    let thrown: unknown;
    try {
      getServerEnv();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ConfigError);
    const message = (thrown as ConfigError).message;
    expect(message).toContain("SUPABASE_URL");
    expect(message).not.toContain("super-secret-value-that-must-not-leak");
  });

  it("rejects a session secret that is too short to be useful", () => {
    process.env["SESSION_SECRET"] = "short";
    expect(() => getServerEnv()).toThrow(/SESSION_SECRET/);
  });

  it("rejects a demo repository that is not owner/name", () => {
    process.env["GITHUB_DEMO_REPO"] = "just-a-name";
    expect(() => getServerEnv()).toThrow(/GITHUB_DEMO_REPO/);
  });

  it("coerces string-encoded numbers from a .env file", () => {
    process.env["EMBEDDING_DIMENSIONS"] = "768";
    process.env["MAX_FILE_BYTES"] = "12345";

    const env = getServerEnv();

    expect(env.EMBEDDING_DIMENSIONS).toBe(768);
    expect(env.MAX_FILE_BYTES).toBe(12345);
  });

  it.each([
    ["true", true],
    ["1", true],
    ["yes", true],
    ["false", false],
    ["0", false],
    ["off", false],
  ])("parses %s as the boolean %s", (input, expected) => {
    process.env["INDEX_WORKER_ENABLED"] = input;
    expect(getServerEnv().INDEX_WORKER_ENABLED).toBe(expected);
  });

  it("splits FRONTEND_ORIGIN into a trimmed allowlist", () => {
    process.env["FRONTEND_ORIGIN"] = "http://localhost:8080, https://app.example.com ,";
    expect(getServerEnv().FRONTEND_ORIGIN).toEqual([
      "http://localhost:8080",
      "https://app.example.com",
    ]);
  });

  it("reads platform bindings injected at runtime", () => {
    setRuntimeEnv({ LLM_MODEL: "from-bindings" });
    expect(getServerEnv().LLM_MODEL).toBe("from-bindings");
  });

  it("ignores non-string runtime binding values", () => {
    setRuntimeEnv({ LLM_MODEL: { nested: true } });
    expect(getServerEnv().LLM_MODEL).toBe("gpt-4o-mini");
  });
});

describe("optional credentials left blank", () => {
  // Regression: copying .env.example verbatim and leaving optional keys empty
  // used to abort the whole process, so a blank line meant "invalid" instead of
  // "not configured yet".
  it("treats an empty value as absent, not invalid", () => {
    process.env["GITHUB_CLIENT_ID"] = "";
    process.env["GITHUB_CLIENT_SECRET"] = "";
    process.env["GITHUB_WEBHOOK_SECRET"] = "";
    process.env["LLM_API_KEY"] = "";
    process.env["INTERNAL_JOB_TICK_SECRET"] = "";
    process.env["GITHUB_DEMO_REPO"] = "";

    const env = getServerEnv();

    expect(env.GITHUB_CLIENT_ID).toBeUndefined();
    expect(env.GITHUB_CLIENT_SECRET).toBeUndefined();
    expect(env.GITHUB_WEBHOOK_SECRET).toBeUndefined();
    expect(env.LLM_API_KEY).toBeUndefined();
    expect(env.INTERNAL_JOB_TICK_SECRET).toBeUndefined();
    expect(env.GITHUB_DEMO_REPO).toBeUndefined();
  });

  it("treats whitespace-only values as absent", () => {
    process.env["GITHUB_CLIENT_ID"] = "   ";
    expect(getServerEnv().GITHUB_CLIENT_ID).toBeUndefined();
  });

  it("treats an empty session secret as unconfigured rather than throwing", () => {
    // Consistent with every other optional credential: blank means absent.
    // Signing then fails closed with CONFIG_INVALID, and readiness says so.
    process.env["SESSION_SECRET"] = "";

    const env = getServerEnv();
    expect(env.SESSION_SECRET).toBeUndefined();

    const readiness = describeReadiness(env);
    expect(readiness.ready).toBe(false);
    expect(readiness.issues.map((i) => i.feature)).toContain("session");
  });

  it("still rejects a session secret that is present but too short", () => {
    process.env["SESSION_SECRET"] = "short";
    expect(() => getServerEnv()).toThrow(/SESSION_SECRET/);
  });

  it("reports a blank credential as unconfigured in readiness", () => {
    process.env["LLM_API_KEY"] = "";
    const readiness = describeReadiness(getServerEnv());

    expect(readiness.llmConfigured).toBe(false);
    expect(readiness.issues.map((i) => i.feature)).toContain("answer_generation");
  });

  it("accepts the dashboard-style Supabase URL that already ends in /rest/v1/", () => {
    process.env["SUPABASE_URL"] = "https://abcdefgh.supabase.co/rest/v1/";
    expect(getServerEnv().SUPABASE_URL).toBe("https://abcdefgh.supabase.co/rest/v1/");
  });
});

describe("describeReadiness", () => {
  it("reports every unconfigured feature with the variables that fix it", () => {
    const readiness = describeReadiness(getServerEnv());

    expect(readiness.ready).toBe(false);
    const features = readiness.issues.map((issue) => issue.feature);
    expect(features).toContain("database");
    expect(features).toContain("session");
    expect(features).toContain("answer_generation");
    expect(features).toContain("indexing");
    expect(features).toContain("github_private_repositories");

    const databaseIssue = readiness.issues.find((issue) => issue.feature === "database");
    expect(databaseIssue?.variables).toEqual(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  });

  it("is ready once persistence and session signing are configured", () => {
    process.env["SUPABASE_URL"] = "https://example.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "service-role-key";
    process.env["SESSION_SECRET"] = "s".repeat(48);

    const readiness = describeReadiness(getServerEnv());

    expect(readiness.ready).toBe(true);
    expect(readiness.databaseConfigured).toBe(true);
    expect(readiness.llmConfigured).toBe(false);
  });

  it("flags a disabled worker with no protected tick endpoint", () => {
    process.env["SUPABASE_URL"] = "https://example.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "service-role-key";
    process.env["SESSION_SECRET"] = "s".repeat(48);
    process.env["INDEX_WORKER_ENABLED"] = "false";

    const readiness = describeReadiness(getServerEnv());

    expect(readiness.issues.map((i) => i.feature)).toContain("index_worker");
  });

  it("flags a token encryption key that is not 32 bytes in production", () => {
    process.env["APP_ENV"] = "production";
    process.env["SUPABASE_URL"] = "https://example.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "key";
    process.env["SESSION_SECRET"] = "s".repeat(48);
    process.env["TOKEN_ENCRYPTION_KEY"] = "dG9vLXNob3J0";

    const readiness = describeReadiness(getServerEnv());

    expect(readiness.issues.map((i) => i.feature)).toContain("credential_encryption");
  });

  it("accepts a 32-byte base64 token encryption key in production", () => {
    process.env["APP_ENV"] = "production";
    process.env["SUPABASE_URL"] = "https://example.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "key";
    process.env["SESSION_SECRET"] = "s".repeat(48);
    process.env["TOKEN_ENCRYPTION_KEY"] = Buffer.alloc(32, 7).toString("base64");

    const readiness = describeReadiness(getServerEnv());

    expect(readiness.issues.map((i) => i.feature)).not.toContain("credential_encryption");
  });

  it("flags an embedding width that the pgvector HNSW index cannot hold", () => {
    // Regression: a 3072-dimension model made migration 0001 fail outright
    // with `54000: column cannot have more than 2000 dimensions for hnsw
    // index`. Readiness must surface it before a migration is attempted.
    process.env["EMBEDDING_DIMENSIONS"] = "3072";

    const readiness = describeReadiness(getServerEnv());

    expect(readiness.issues.map((i) => i.feature)).toContain("vector_index");
    expect(readiness.issues.find((i) => i.feature === "vector_index")?.variables).toEqual([
      "EMBEDDING_DIMENSIONS",
    ]);
  });

  it("accepts the 1536-dimension width used by this project", () => {
    process.env["EMBEDDING_DIMENSIONS"] = "1536";

    expect(describeReadiness(getServerEnv()).issues.map((i) => i.feature)).not.toContain(
      "vector_index",
    );
  });

  it("never echoes a configured secret value in an issue message", () => {
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "eyJhbGciOiJIUzI1NiJ9.super-secret";
    delete process.env["SUPABASE_URL"];

    const readiness = describeReadiness(getServerEnv());

    expect(JSON.stringify(readiness)).not.toContain("super-secret");
  });
});
