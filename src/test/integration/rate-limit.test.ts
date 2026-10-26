// @vitest-environment node
/**
 * The distributed rate limiter, against the live database.
 *
 * The property that matters is not "it counts" - the in-process version already
 * did - but that the count is **shared and atomic**. Both are checked here
 * against `fn_rate_limit` itself, because a limiter that admits more than its
 * limit under concurrency is worse than no limiter: it looks configured.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { vi } from "vitest";

import { getServerEnv } from "@/server/config/env";

// These tests make several serial round trips to a remote Postgres instance.
// The 5 s default is a latency assertion in disguise and made the suite flaky;
// the assertions themselves are about limiter arithmetic, not network speed.
vi.setConfig({ testTimeout: 30_000 });

function loadDotEnv(): void {
  const path = join(process.cwd(), ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (k !== "" && process.env[k] === undefined) process.env[k] = v;
  }
}
loadDotEnv();

function databaseConfigured(): boolean {
  try {
    const env = getServerEnv();
    return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
  } catch {
    return false;
  }
}

const HAS_DB = databaseConfigured();

if (!HAS_DB) {
  console.warn(
    "[rate-limit] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set - " +
      "distributed limiter checks are being SKIPPED.",
  );
}

/** Unique per run so a leftover row cannot change the result. */
const runKey = `test:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

describe.skipIf(!HAS_DB)("fn_rate_limit (live database)", () => {
  /**
   * Most assertions use a long window.
   *
   * A fixed-window limiter genuinely admits a few extra requests when the
   * window rolls over between two calls, so asserting an exact sequence on a
   * 60-second window is flaky by construction: it fails whenever the test
   * happens to straddle a minute boundary. A one-hour window removes the
   * boundary from the picture while exercising exactly the same arithmetic.
   */
  const LONG_WINDOW = 3600;

  async function call(key: string, limit: number, windowSeconds = LONG_WINDOW) {
    const { getDb } = await import("@/server/db/supabase");
    const { data, error } = await getDb().rpc("fn_rate_limit", {
      p_key: key,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) throw new Error(error.message);
    return data[0] as { allowed: boolean; remaining: number; retry_after_seconds: number };
  }

  async function readCounter(key: string): Promise<number | undefined> {
    const { getDb } = await import("@/server/db/supabase");
    const { data } = await getDb()
      .from("rate_limit_counters")
      .select("count")
      .eq("key", key)
      .limit(1);
    return (data?.[0] as { count?: number } | undefined)?.count;
  }

  it("admits up to the limit, then refuses", async () => {
    const key = `${runKey}:basic`;
    const verdicts: boolean[] = [];
    for (let i = 0; i < 5; i += 1) verdicts.push((await call(key, 3)).allowed);

    expect(verdicts).toEqual([true, true, true, false, false]);
  });

  it("counts down the remaining budget", async () => {
    const key = `${runKey}:remaining`;
    expect((await call(key, 3)).remaining).toBe(2);
    expect((await call(key, 3)).remaining).toBe(1);
    expect((await call(key, 3)).remaining).toBe(0);
    expect((await call(key, 3)).remaining).toBe(0);
  });

  it("reports a positive retry delay, bounded by the window", async () => {
    const short = await call(`${runKey}:retry-short`, 1, 60);
    expect(short.retry_after_seconds).toBeGreaterThan(0);
    expect(short.retry_after_seconds).toBeLessThanOrEqual(60);

    const long = await call(`${runKey}:retry-long`, 1, LONG_WINDOW);
    expect(long.retry_after_seconds).toBeGreaterThan(0);
    expect(long.retry_after_seconds).toBeLessThanOrEqual(LONG_WINDOW);
  });

  it("keeps separate keys separate", async () => {
    const a = `${runKey}:a`;
    const b = `${runKey}:b`;
    expect((await call(a, 1)).allowed).toBe(true);
    expect((await call(a, 1)).allowed).toBe(false);
    // A different key must be untouched by the first exhausting its budget.
    expect((await call(b, 1)).allowed).toBe(true);
  });

  it("does not over-admit under a heavy burst", async () => {
    // The test that found the real bug.
    //
    // `extract(epoch from now())::integer` rounds to nearest instead of
    // truncating, so callers arriving near a window boundary derived window
    // starts one second apart. They then wrote to two different "same" windows
    // and reset each other's count: a 50-call burst against a limit of 3
    // admitted 12. `floor()` fixed it, and this assertion is what keeps it fixed.
    const key = `${runKey}:burst`;
    const results = await Promise.all(Array.from({ length: 50 }, () => call(key, 3)));
    const admitted = results.filter((r) => r.allowed).length;

    expect(admitted).toBe(3);
    expect(await readCounter(key)).toBe(50);
  });

  it("does not over-admit under moderate concurrency", async () => {
    const key = `${runKey}:concurrent`;
    const results = await Promise.all(Array.from({ length: 20 }, () => call(key, 10)));
    expect(results.filter((r) => r.allowed).length).toBe(10);
  });

  it("records a count matching the calls made, sequentially", async () => {
    const key = `${runKey}:counted`;
    for (let i = 0; i < 12; i += 1) await call(key, 100);
    expect(await readCounter(key)).toBe(12);
  });

  it("never derives two window starts for the same second", async () => {
    // The root cause stated as its own assertion. Two calls in the same window
    // must land on one row; if they do not, the count is being reset.
    const key = `${runKey}:window`;
    await call(key, 100);
    await call(key, 100);
    const { getDb } = await import("@/server/db/supabase");
    const { data } = await getDb().from("rate_limit_counters").select("count").eq("key", key);
    expect(data?.length).toBe(1);
  });

  it("never reports a negative remaining budget", async () => {
    const key = `${runKey}:floor`;
    for (let i = 0; i < 6; i += 1) {
      expect((await call(key, 2)).remaining).toBeGreaterThanOrEqual(0);
    }
  });

  afterAll(async () => {
    if (!HAS_DB) return;
    const { getDb } = await import("@/server/db/supabase");
    await getDb().from("rate_limit_counters").delete().like("key", `${runKey}%`);
  });
});
