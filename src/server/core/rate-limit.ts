/**
 * Per-request rate limit accounting.
 *
 * Two backends behind one contract:
 *
 *  - **Database.** `fn_rate_limit` increments inside a single statement, so
 *    concurrent requests cannot interleave between the read and the write.
 *    This is what makes the budget global across instances.
 *  - **In-process map.** The fallback when the table is absent or the database
 *    is unreachable. Correct for one process, but each isolate gets its own
 *    budget - which is exactly the gap this replaces.
 *
 * A failed database call degrades to the local counter rather than failing the
 * request: a limiter that takes the site down when its own store hiccups is
 * worse than a temporarily loose limit.
 */

import { getServerEnv } from "../config/env";

interface Window {
  count: number;
  resetAt: number;
}

const windows = new Map<string, Window>();
const MAX_TRACKED_KEYS = 10_000;

let lastSweep = Date.now();

function sweep(now: number): void {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, window] of windows) {
    if (window.resetAt <= now) windows.delete(key);
  }
  // Bound memory if a flood of distinct keys arrives within one sweep interval.
  if (windows.size > MAX_TRACKED_KEYS) {
    const oldest = [...windows.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
    for (const [key] of oldest.slice(0, windows.size - MAX_TRACKED_KEYS)) windows.delete(key);
  }
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window resets. */
  retryAfterSeconds: number;
  /** Which backend answered. For logging; never sent to the client. */
  source: "database" | "memory";
}

/**
 * `undefined` until the first call decides, then cached.
 *
 * Tri-state on purpose: `null` means "the database path is not usable, stop
 * asking", `undefined` means "not tried yet".
 */
let backend:
  ((key: string, limit: number) => Promise<RateLimitResult | undefined>) | null | undefined;

/** Forgets the cached backend decision. Tests use this. */
export function resetRateLimitBackend(): void {
  backend = undefined;
}

async function consumeRateLimitDistributed(
  key: string,
  limitPerMinute: number,
): Promise<RateLimitResult | undefined> {
  const { getDb } = await import("../db/supabase");
  const { data, error } = await getDb().rpc("fn_rate_limit", {
    p_key: key,
    p_limit: limitPerMinute,
    p_window_seconds: 60,
  });

  // An undefined result means "use the local counter", not "allow".
  if (error || !Array.isArray(data) || data.length === 0) return undefined;

  const row = data[0] as {
    allowed?: boolean;
    remaining?: number;
    retry_after_seconds?: number;
  };
  return {
    allowed: row.allowed === true,
    limit: limitPerMinute,
    remaining: typeof row.remaining === "number" ? row.remaining : 0,
    retryAfterSeconds: typeof row.retry_after_seconds === "number" ? row.retry_after_seconds : 60,
    source: "database",
  };
}

/**
 * Counts one request against `key`.
 *
 * Falls back to the in-process window whenever the database path is
 * unavailable, so an un-migrated deployment or a brief outage degrades to the
 * previous behaviour instead of failing every request.
 */
export async function consumeRateLimit(
  key: string,
  limitPerMinute: number,
): Promise<RateLimitResult> {
  if (backend === undefined) {
    try {
      // The database backend shares one budget across instances; the in-process
      // one is free but means N times the limit for N instances. The flag picks
      // between them - see RATE_LIMIT_DISTRIBUTED in config/env.ts.
      if (getServerEnv().RATE_LIMIT_DISTRIBUTED) {
        const { getDb } = await import("../db/supabase");
        getDb();
        backend = consumeRateLimitDistributed;
      } else {
        backend = null;
      }
    } catch {
      backend = null;
    }
  }

  if (backend) {
    try {
      const result = await backend(key, limitPerMinute);
      if (result) return result;
      // The RPC is missing or failed. Stop asking for the life of this process
      // rather than paying a database round trip per request to rediscover it.
      backend = null;
    } catch {
      backend = null;
    }
  }

  return { ...consumeRateLimitLocal(key, limitPerMinute), source: "memory" };
}

/** The in-process window: correct for one isolate, and the fallback path. */
function consumeRateLimitLocal(
  key: string,
  limitPerMinute: number,
): Omit<RateLimitResult, "source"> {
  const now = Date.now();
  sweep(now);

  const existing = windows.get(key);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + 60_000;
    windows.set(key, { count: 1, resetAt });
    return {
      allowed: true,
      limit: limitPerMinute,
      remaining: limitPerMinute - 1,
      retryAfterSeconds: 60,
    };
  }

  existing.count += 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  return {
    allowed: existing.count <= limitPerMinute,
    limit: limitPerMinute,
    remaining: Math.max(0, limitPerMinute - existing.count),
    retryAfterSeconds,
  };
}

/**
 * Best-effort client identity for logging and rate-limit bucketing.
 *
 * `X-Forwarded-For` is deliberately **not** trusted by default. In this runtime
 * a handler receives a Web `Request`, not a socket, so there is no way to read
 * the real peer address - which means every forwarded header is whatever the
 * client chose to send. Trusting it would let one caller mint a fresh rate
 * limit bucket per request by rotating the header, defeating the limiter
 * completely.
 *
 * `CF-Connecting-IP` is different in kind: Cloudflare overwrites it and strips
 * any client-supplied copy. It is still only believed when
 * `TRUSTED_PROXY_HEADERS` is on, i.e. when the deployment really is fronted by
 * that proxy.
 *
 * The limiter does not depend on this: its key also contains a server-issued
 * session id, which a client cannot forge. The address is a secondary signal.
 */
export function clientAddress(request: Request): string {
  try {
    if (getServerEnv().TRUSTED_PROXY_HEADERS) {
      const connecting = request.headers.get("cf-connecting-ip");
      if (connecting) return connecting;
      const realIp = request.headers.get("x-real-ip");
      if (realIp) return realIp;
    }
  } catch {
    // Configuration is unreadable on the response path. Fall through rather
    // than throwing from a function that is only a heuristic.
  }
  return "unknown";
}
