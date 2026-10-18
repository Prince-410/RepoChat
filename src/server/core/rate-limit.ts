/**
 * Per-instance fixed-window rate limiter.
 *
 * Backed by an in-process map: correct for a single Node process and for a
 * long-lived Worker isolate, and a meaningful brake against accidental client
 * loops. It is NOT a distributed limiter - see docs/SECURITY.md for the
 * production requirement (Supabase/Redis-backed or edge rate limiting).
 */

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

/** Best-effort client identity for rate limiting and log correlation. */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip") ?? "unknown";
}
