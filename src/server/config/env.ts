/**
 * Server-only environment configuration.
 *
 * Three rules drive the design:
 *  1. Structure is validated eagerly, so a typo fails fast with a message that
 *     names the variable but never echoes its value.
 *  2. Presence of optional-but-required-for-a-feature credentials is checked
 *     lazily via `describeReadiness()`, so `/api/v1/health/ready` can report
 *     exactly what is missing instead of the process refusing to boot.
 *  3. Values are read from `process.env` (Node / `vite dev`) and from injected
 *     runtime bindings (Cloudflare Workers), where `process` is unavailable.
 *
 * Never import this module from a client component, a loader that runs on the
 * client, or anything else that can reach the browser bundle.
 */

import { z } from "zod";

if (typeof window !== "undefined") {
  throw new Error("src/server/config/env.ts must never be imported in the browser bundle");
}

const boolish = z.union([z.boolean(), z.string()]).transform((value, ctx) => {
  if (typeof value === "boolean") return value;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on", ""].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  ctx.addIssue({ code: z.ZodIssueCode.custom, message: "expected a boolean value" });
  return z.NEVER;
});

const csv = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );

/**
 * An optional credential that is simply "not configured yet".
 *
 * A blank line in `.env` is the natural way to disable an optional feature, so
 * an empty string must mean *absent*, not *invalid*. Without this, copying
 * `.env.example` verbatim and leaving the optional keys empty aborts the whole
 * process instead of running in degraded mode.
 */
const optionalSecret = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

/**
 * Shape validation only. Absent optional values become `undefined`; presence of
 * a credential that a feature needs is asserted by `describeReadiness()`.
 */
const schema = z.object({
  APP_ENV: z.enum(["development", "production", "test"]).default("development"),
  LOG_LEVEL: z.enum(["DEBUG", "INFO", "WARN", "ERROR"]).default("INFO"),

  FRONTEND_ORIGIN: csv,

  SUPABASE_URL: optionalSecret
    .refine((value) => value === undefined || /^https?:\/\//.test(value), {
      message: "must be an absolute http(s) URL",
    })
    .refine(
      (value) =>
        value === undefined || !value.startsWith("http://") || /^http:\/\/localhost/.test(value),
      {
        message: "must be an https URL unless it points at localhost",
      },
    ),
  SUPABASE_SERVICE_ROLE_KEY: optionalSecret,

  SESSION_SECRET: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().min(32, "must be at least 32 characters").optional(),
  ),
  TOKEN_ENCRYPTION_KEY: optionalSecret,

  GITHUB_CLIENT_ID: optionalSecret,
  GITHUB_CLIENT_SECRET: optionalSecret,
  GITHUB_WEBHOOK_SECRET: optionalSecret,
  /**
   * GitHub *Apps* support PKCE; OAuth Apps do not. Off by default so the
   * standard OAuth App flow is unchanged.
   */
  GITHUB_USE_PKCE: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    boolish.default(false),
  ),

  /**
   * There is deliberately no deployment-wide GitHub token in the runtime.
   *
   * Every GitHub call is made with the signed-in user's own credential. A
   * shared server-side token would be a fallback identity, which is exactly
   * what the authorization boundary must not have: a user whose credential is
   * missing or revoked must fail closed, not continue on someone else's
   * budget. Scripts under `scripts/` may still use their own token for local
   * diagnostics, outside any request path.
   */
  GITHUB_DEMO_REPO: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z
      .string()
      .regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/, "must look like owner/name")
      .optional(),
  ),

  LLM_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
  LLM_API_KEY: optionalSecret,
  LLM_MODEL: z.string().min(1).default("gpt-4o-mini"),

  EMBEDDING_BASE_URL: optionalSecret.refine(
    (value) => value === undefined || /^https?:\/\//.test(value),
    { message: "must be an absolute http(s) URL" },
  ),
  EMBEDDING_API_KEY: optionalSecret,
  EMBEDDING_MODEL: z.string().min(1).default("text-embedding-3-small"),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().min(64).max(4096).default(1536),
  EMBEDDING_VERSION: z.string().min(1).default("te-v1"),

  MAX_REPOSITORY_FILES: z.coerce.number().int().min(1).max(200000).default(4000),
  MAX_FILE_BYTES: z.coerce.number().int().min(256).default(400000),
  MAX_CHUNK_LINES: z.coerce.number().int().min(10).max(1000).default(120),
  MAX_CHUNK_BYTES: z.coerce.number().int().min(512).default(12000),
  MAX_REPOSITORY_BYTES: z.coerce.number().int().min(1024).default(40000000),

  MAX_QUESTION_CHARS: z.coerce.number().int().min(32).max(100000).default(8000),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(60),
  RATE_LIMIT_ASK_PER_MINUTE: z.coerce.number().int().min(1).default(10),

  INDEX_WORKER_ENABLED: boolish.default(true),
  INDEX_WORKER_INTERVAL_MS: z.coerce.number().int().min(250).max(600000).default(2000),
  INDEX_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),

  /**
   * Believe `CF-Connecting-IP` / `X-Real-IP` as the caller's address.
   *
   * Off by default. Turn it on only when the service really is behind a proxy
   * that overwrites those headers; otherwise a caller can send any value and
   * the rate limiter buckets by whatever they sent. See
   * `src/server/core/rate-limit.ts`.
   */
  TRUSTED_PROXY_HEADERS: boolish.default(false),

  /**
   * Use the Postgres-backed rate limiter instead of the in-process one.
   *
   * On by default because it is the only backend whose budget is shared across
   * instances. The in-process counter is correct for one process and free, but
   * N instances mean N times the intended limit - a limit that looks configured
   * and is not.
   *
   * The cost is one database round trip per request. Set it to false for a
   * single-instance deployment where that latency matters and per-process
   * accounting is genuinely sufficient.
   */
  RATE_LIMIT_DISTRIBUTED: boolish.default(true),
  INTERNAL_JOB_TICK_SECRET: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().min(16).optional(),
  ),
});

export type ServerEnv = z.infer<typeof schema>;

export class ConfigError extends Error {
  readonly issues: readonly string[];
  constructor(issues: readonly string[]) {
    super(
      `Invalid server configuration: ${issues.join("; ")}. ` +
        "See .env.example for the expected shape. (values are never logged)",
    );
    this.name = "ConfigError";
    this.issues = issues;
  }
}

type RawEnv = Record<string, string | undefined>;

let runtimeEnv: RawEnv = {};
let cached: ServerEnv | undefined;

/**
 * Injects platform bindings. Called from `src/server.ts` with the Cloudflare
 * Workers `env` object so secrets do not have to live in `process.env`.
 */
export function setRuntimeEnv(env: unknown): void {
  if (env == null || typeof env !== "object") return;
  const collected: RawEnv = {};
  for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
    if (typeof value === "string") collected[key] = value;
    else if (typeof value === "number" || typeof value === "boolean") {
      collected[key] = String(value);
    }
  }
  runtimeEnv = { ...runtimeEnv, ...collected };
  cached = undefined;
}

function readRawEnv(): RawEnv {
  const fromProcess: RawEnv =
    typeof process !== "undefined" && process.env
      ? (process.env as Record<string, string | undefined>)
      : {};
  // Explicit runtime bindings are merged first so an operator can override a
  // platform-level secret without editing the deployment bundle.
  return { ...runtimeEnv, ...fromProcess };
}

/** Test seam: drops all injected platform bindings and re-parses on next read. */
export function clearRuntimeEnv(): void {
  runtimeEnv = {};
  cached = undefined;
}

/** Test seam: forces re-parsing on next access. */
export function resetEnvCache(): void {
  cached = undefined;
}

export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = schema.safeParse(readRawEnv());
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const key = issue.path.join(".") || "(root)";
      return `${key}: ${issue.message}`;
    });
    throw new ConfigError(issues);
  }
  cached = parsed.data;
  return cached;
}

export function isProduction(env: ServerEnv = getServerEnv()): boolean {
  return env.APP_ENV === "production";
}

// ---------------------------------------------------------------------------
// Derived helpers
// ---------------------------------------------------------------------------

export function githubCallbackUrl(origin: string, env: ServerEnv = getServerEnv()): string {
  return new URL("/api/v1/github/callback", origin).toString();
}

export function isBase64Key32(value: string): boolean {
  try {
    const decoded = base64ToBytes(value);
    return decoded.length === 32;
  } catch {
    return false;
  }
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ---------------------------------------------------------------------------
// Readiness
// ---------------------------------------------------------------------------

/** pgvector HNSW hard limit; see migration 0001 for the full rationale. */
export const HNSW_MAX_DIMENSIONS = 2000;

export interface ReadinessIssue {
  feature: string;
  variables: string[];
  message: string;
}

/**
 * Reports which features cannot run with the current configuration. Drives
 * `GET /api/v1/health/ready` so an operator learns exactly which secret to set
 * instead of getting a generic 500 from an unrelated route.
 */
export function describeReadiness(env: ServerEnv = getServerEnv()): {
  ready: boolean;
  issues: ReadinessIssue[];
  databaseConfigured: boolean;
  llmConfigured: boolean;
  embeddingConfigured: boolean;
  githubOAuthConfigured: boolean;
} {
  const issues: ReadinessIssue[] = [];

  const databaseConfigured = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
  if (!databaseConfigured) {
    issues.push({
      feature: "database",
      variables: ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"],
      message: "Persistence and vector search are unavailable.",
    });
  }

  if (!env.SESSION_SECRET) {
    issues.push({
      feature: "session",
      variables: ["SESSION_SECRET"],
      message: "Session cookies cannot be signed, so no request can be authorized.",
    });
  }

  const llmConfigured = Boolean(env.LLM_API_KEY);
  if (!llmConfigured) {
    issues.push({
      feature: "answer_generation",
      variables: ["LLM_API_KEY"],
      message: "Questions cannot be answered until an LLM credential is set.",
    });
  }

  const embeddingConfigured = Boolean(env.EMBEDDING_BASE_URL && env.EMBEDDING_API_KEY);
  if (!embeddingConfigured) {
    issues.push({
      feature: "indexing",
      variables: ["EMBEDDING_BASE_URL", "EMBEDDING_API_KEY"],
      message: "Repositories cannot be embedded or searched.",
    });
  }

  const githubOAuthConfigured = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
  if (!githubOAuthConfigured) {
    issues.push({
      feature: "github_sign_in",
      variables: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
      message: "GitHub sign-in is unavailable, and no repository feature will work without it.",
    });
    issues.push({
      feature: "github_private_repositories",
      variables: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
      message: "Private repository access requires GitHub OAuth configuration.",
    });
  }

  if (env.INDEX_WORKER_ENABLED === false && !env.INTERNAL_JOB_TICK_SECRET) {
    issues.push({
      feature: "index_worker",
      variables: ["INTERNAL_JOB_TICK_SECRET"],
      message: "The worker is disabled and no tick endpoint is protected, so jobs would never run.",
    });
  }

  // pgvector's HNSW index refuses more than 2000 dimensions, which surfaces as
  // `54000: column cannot have more than 2000 dimensions for hnsw index` and
  // aborts the whole migration. Catching it here turns a failed migration
  // into a readable configuration message.
  if (env.EMBEDDING_DIMENSIONS > HNSW_MAX_DIMENSIONS) {
    issues.push({
      feature: "vector_index",
      variables: ["EMBEDDING_DIMENSIONS"],
      message:
        `The embedding width ${env.EMBEDDING_DIMENSIONS} exceeds the ${HNSW_MAX_DIMENSIONS}-dimension ` +
        "limit of the pgvector HNSW index and will fail migration 0001. Request a smaller " +
        "`dimensions` value from the provider, or switch the index to ivfflat.",
    });
  }

  if (
    env.APP_ENV === "production" &&
    env.TOKEN_ENCRYPTION_KEY &&
    !isBase64Key32(env.TOKEN_ENCRYPTION_KEY)
  ) {
    issues.push({
      feature: "credential_encryption",
      variables: ["TOKEN_ENCRYPTION_KEY"],
      message: "Must be a base64-encoded 32-byte key.",
    });
  }

  return {
    // The landing page and demo-repository flow must still work when only the
    // LLM/embedding credentials are absent, so readiness distinguishes
    // "database unreachable" from "feature not configured".
    ready: databaseConfigured && Boolean(env.SESSION_SECRET),
    issues,
    databaseConfigured,
    llmConfigured,
    embeddingConfigured,
    githubOAuthConfigured,
  };
}
