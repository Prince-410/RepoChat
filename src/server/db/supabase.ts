/**
 * Server-side database client.
 *
 * Uses `@supabase/postgrest-js` directly rather than `@supabase/supabase-js`:
 * this backend only reads and writes tables and calls RPCs, so the auth,
 * realtime and storage clients (~580 KB of server bundle) would be dead weight.
 *
 * Uses only the service-role key and only from server code. The browser bundle
 * never receives this module: the guard below turns an accidental client import
 * into a loud failure rather than shipping the key.
 *
 * The service-role key bypasses RLS, so every call made through this module is
 * responsible for its own authorization. Passing `p_session_id` into the RPCs
 * in `0001_init.sql` means the database enforces ownership a second time.
 */

import { PostgrestClient } from "@supabase/postgrest-js";
import { getServerEnv } from "../config/env";
import { AppError } from "../core/errors";

if (typeof window !== "undefined") {
  throw new Error("src/server/db/supabase.ts must never be imported in the browser bundle");
}

let client: PostgrestClient | undefined;

export interface SupabaseFailure {
  message: string;
  code?: string | undefined;
  details?: string | undefined;
  hint?: string | undefined;
}

function requireConfig(): { url: string; key: string } {
  const env = getServerEnv();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new AppError("CONFIG_INVALID", {
      logReason: "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured",
    });
  }
  return { url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY };
}

/**
 * Normalizes the configured project URL into a PostgREST root.
 *
 * The Supabase dashboard shows a `.../rest/v1/` URL on several screens, and
 * pasting that where `SUPABASE_URL` is expected is the single most common
 * misconfiguration. Stripping it here turns a confusing "table not found" from
 * `.../rest/v1/rest/v1` into the intended endpoint.
 */
export function toPostgrestRoot(configuredUrl: string): string {
  const withoutTrailingSlash = configuredUrl.replace(/\/+$/, "");
  return withoutTrailingSlash.endsWith("/rest/v1")
    ? withoutTrailingSlash
    : `${withoutTrailingSlash}/rest/v1`;
}

export function getDb(): PostgrestClient {
  if (client) return client;
  const { url, key } = requireConfig();
  client = new PostgrestClient(toPostgrestRoot(url), {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    // PostgREST failures are mapped by requireOk(); silent retries would hide
    // real outages and duplicate writes.
    fetch: (input, init) => fetch(input, init),
  });
  return client;
}

/**
 * Converts a PostgREST error into the documented error shape. Postgres error
 * codes are mapped to safe client-visible codes; the raw message is only ever
 * logged, never returned.
 */
export function requireOk<T>(
  result: { data: T | null; error: SupabaseFailure | null },
  context: string,
): T {
  if (result.error) {
    throw new AppError(mapPostgrestError(result.error), {
      logReason: `${context}: ${result.error.code ?? "unknown"} ${result.error.message}`,
    });
  }
  if (result.data === null) {
    throw new AppError("INTERNAL_ERROR", { logReason: `${context}: query returned null data` });
  }
  return result.data;
}

/** Non-throwing variant for call sites that treat absence as a valid outcome. */
export function inspect<T>(
  result: { data: T | null; error: SupabaseFailure | null },
  context: string,
): T | null {
  if (result.error) {
    throw new AppError(mapPostgrestError(result.error), {
      logReason: `${context}: ${result.error.code ?? "unknown"} ${result.error.message}`,
    });
  }
  return result.data;
}

type MappedCode = "INTERNAL_ERROR" | "VALIDATION_FAILED" | "FORBIDDEN" | "NOT_FOUND";

function mapPostgrestError(error: SupabaseFailure): MappedCode {
  switch (error.code) {
    case "23505": // unique_violation
    case "23503": // foreign_key_violation
    case "23514": // check_violation
      return "VALIDATION_FAILED";
    case "42501": // insufficient_privilege - an RLS denial
      return "FORBIDDEN";
    case "PGRST116": // no rows for a single-row request
      return "NOT_FOUND";
    default:
      return "INTERNAL_ERROR";
  }
}

/** Test seam so a suite can inject a fake client. */
export function __setDbForTesting(next: PostgrestClient | undefined): void {
  client = next;
}
