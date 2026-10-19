/**
 * Per-instance fixed-window rate limiter.
 *
 * Backed by an in-process map: correct for a single Node process and for a
 * long-lived Worker isolate, and a meaningful brake against accidental client
 * loops. It is NOT a distributed limiter - see docs/SECURITY.md for the
 * production requirement (Supabase/Redis-backed or edge rate limiting).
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
}

export function consumeRateLimit(key: string, limitPerMinute: number): RateLimitResult {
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
