// @vitest-environment node
/**
 * Embedding retry policy.
 *
 * The policy this pins: a 429 is a *rate limit*, not a blip. Retrying it in
 * under a second - which is what a single shared backoff constant produces -
 * guarantees every attempt lands inside the same window the provider is
 * counting, so the run fails for a reason that has nothing to do with the code.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Embedder, EmbeddingProviderError, parseRetryAfter } from "./embedder";
import type { EmbedderConfig } from "./embedder";

const CONFIG: EmbedderConfig = {
  baseUrl: "https://provider.test/v1",
  apiKey: "test-key",
  model: "test-model",
  dimensions: 1536,
  version: "test-v1",
};

function respond(status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: { message: "nope" } }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/**
 * A correctly-shaped vector.
 *
 * The embedder verifies the returned width against the configured width on
 * every response - that check is the point, so a mock returning a 1-element
 * vector is rejected rather than silently accepted.
 */
function VECTOR(fill: number): number[] {
  return Array.from({ length: CONFIG.dimensions }, () => fill);
}
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Settles `promise` by advancing fake timers until it resolves.
 *
 * Tests that need to observe an *intermediate* state drive the timers
 * themselves rather than using this.
 */
async function withTimers<T>(promise: Promise<T>): Promise<T> {
  const settled = promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );
  for (let i = 0; i < 300; i += 1) {
    let done = false;
    settled.then(
      () => {
        done = true;
      },
      () => {
        done = true;
      },
    );
    await Promise.resolve();
    if (done) break;
    await vi.advanceTimersByTimeAsync(1_000);
  }
  const result = await settled;
  if (!result.ok) throw result.error;
  return result.value;
}

describe("parseRetryAfter", () => {
  it("reads a delay in seconds", () => {
    expect(parseRetryAfter("30")).toBe(30);
    expect(parseRetryAfter("0")).toBe(0);
  });

  it("reads an HTTP date", () => {
    const future = new Date(Date.now() + 45_000).toUTCString();
    expect(parseRetryAfter(future)).toBeGreaterThan(30);
  });

  it("ignores an absent or unparseable value", () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
  });

  it("never returns a negative delay for a past date", () => {
    const past = new Date(Date.now() - 60_000).toUTCString();
    expect(parseRetryAfter(past)).toBe(0);
  });
});

describe("Embedder retry policy", () => {
  it("does not retry a 400", async () => {
    const fetcher = vi.fn(async () => respond(400));
    const embedder = new Embedder(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    await expect(withTimers(embedder.embedAll(["a"]))).rejects.toBeInstanceOf(
      EmbeddingProviderError,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("recovers when a 429 clears", async () => {
    let calls = 0;
    const fetcher = vi.fn(async () => {
      calls += 1;
      if (calls < 3) return respond(429);
      return new Response(JSON.stringify({ data: [{ embedding: VECTOR(0.1), index: 0 }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const embedder = new Embedder(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    const vectors = await withTimers(embedder.embedAll(["a"]));
    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(CONFIG.dimensions);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("waits at least the Retry-After the provider asked for", async () => {
    let calls = 0;
    const fetcher = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return respond(429, { "retry-after": "30" });
      return new Response(JSON.stringify({ data: [{ embedding: VECTOR(1), index: 0 }] }), {
        status: 200,
      });
    });
    const embedder = new Embedder(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    const promise = withTimers(embedder.embedAll(["a"]));

    // Before the window the provider named, there must be no second attempt.
    await vi.advanceTimersByTimeAsync(29_000);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2_000);
    await promise;
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("keeps retrying a 429 across several windows before giving up", async () => {
    // The old policy gave up after 3 attempts 250 ms apart - all inside the
    // first window. Five attempts with a multi-second floor can actually cross
    // a per-minute budget.
    const fetcher = vi.fn(async () => respond(429, { "retry-after": "5" }));
    const embedder = new Embedder(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    await expect(withTimers(embedder.embedAll(["a"]))).rejects.toBeInstanceOf(
      EmbeddingProviderError,
    );
    expect(fetcher.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("retries a 500 without waiting as long as a 429", async () => {
    const fetcher = vi.fn(async () => respond(500));
    const embedder = new Embedder(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    await expect(withTimers(embedder.embedAll(["a"]))).rejects.toBeInstanceOf(
      EmbeddingProviderError,
    );
    // Transient faults get the short policy: three attempts.
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("stops retrying when the caller cancels", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => respond(429, { "retry-after": "30" }));
    const embedder = new Embedder(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    const promise = embedder.embedAll(["a"], controller.signal).catch(() => "stopped");
    await vi.advanceTimersByTimeAsync(100);
    controller.abort();
    await vi.advanceTimersByTimeAsync(120_000);

    await expect(promise).resolves.toBe("stopped");
  });

  it("preserves input order across batches", async () => {
    const fetcher = vi.fn(async (_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { input: string[] };
      return new Response(
        JSON.stringify({
          data: body.input.map((value, index) => ({
            embedding: VECTOR(Number(value.replace("text", ""))),
            index,
          })),
        }),
        { status: 200 },
      );
    });
    const embedder = new Embedder(CONFIG, {
      fetcher: fetcher as unknown as typeof fetch,
      batchSize: 2,
    });

    const vectors = await withTimers(embedder.embedAll(["text0", "text1", "text2", "text3"]));
    expect(vectors.map((v) => v[0])).toEqual([0, 1, 2, 3]);
  });
});
