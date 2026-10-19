/**
 * Embedding client.
 *
 * Targets any OpenAI-compatible `/embeddings` endpoint, configured by
 * environment. Batches are sent as one request per N inputs, with a bounded
 * retry so a provider blip does not abort a long ingest.
 *
 * The requested vector width is always sent explicitly. Providers differ in
 * their native width (`gemini-embedding-001` is 3072, `text-embedding-3-small`
 * is 1536) and a mismatch with `code_chunks.embedding` would fail at query
 * time, far from the cause - so the width is verified on every response rather
 * than trusted.
 */

import { getServerEnv } from "../config/env";
import { AppError } from "../core/errors";
import { logger } from "../core/logger";

const DEFAULT_BATCH_SIZE = 32;
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * A provider rate limit is a *per-minute* budget, so a sub-second backoff is
 * meaningless against one: three attempts at 250 ms and 500 ms all land inside
 * the same window the limiter is counting. These floors are in seconds because
 * that is the unit the window is expressed in.
 */
const RATE_LIMIT_ATTEMPTS = 5;
const RATE_LIMIT_BASE_DELAY_MS = 5_000;
const TRANSIENT_ATTEMPTS = 3;
const TRANSIENT_BASE_DELAY_MS = 250;
const MAX_BACKOFF_MS = 60_000;

export interface EmbedderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  dimensions: number;
  version: string;
}

export function readEmbedderConfig(): EmbedderConfig {
  const env = getServerEnv();
  if (!env.EMBEDDING_BASE_URL || !env.EMBEDDING_API_KEY) {
    throw new AppError("CONFIG_INVALID", {
      logReason: "EMBEDDING_BASE_URL or EMBEDDING_API_KEY is not configured",
    });
  }
  return {
    baseUrl: env.EMBEDDING_BASE_URL.replace(/\/+$/, ""),
    apiKey: env.EMBEDDING_API_KEY,
    model: env.EMBEDDING_MODEL,
    dimensions: env.EMBEDDING_DIMENSIONS,
    version: env.EMBEDDING_VERSION,
  };
}

export class EmbeddingProviderError extends AppError {
  /** Seconds the provider asked us to wait, from `Retry-After`. */
  override readonly retryAfterSeconds: number | undefined;
  /** True for 429 specifically, which needs a different retry policy. */
  readonly rateLimited: boolean;
  /**
   * Whether the *provider's* status says retrying could help.
   *
   * Carried explicitly rather than re-derived from this error's own status:
   * every `EmbeddingProviderError` reports 502 to the caller, so a provider
   * 400 (malformed request, never going to succeed) would otherwise look
   * retryable just like a 500.
   */
  readonly providerRetryable: boolean;

  constructor(
    message: string,
    options: {
      logReason: string;
      retryable?: boolean;
      retryAfterSeconds?: number | undefined;
      rateLimited?: boolean;
    },
  ) {
    super(options.retryable === false ? "PROVIDER_ERROR" : "PROVIDER_ERROR", {
      message,
      logReason: options.logReason,
      ...(options.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: options.retryAfterSeconds }
        : {}),
    });
    this.name = "EmbeddingProviderError";
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.rateLimited = options.rateLimited ?? false;
    this.providerRetryable = options.retryable !== false;
  }
}

export interface EmbedderOptions {
  batchSize?: number;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

export class Embedder {
  private readonly config: EmbedderConfig;
  private readonly fetcher: typeof fetch;
  private readonly batchSize: number;
  private readonly timeoutMs: number;

  constructor(config: EmbedderConfig, options: EmbedderOptions = {}) {
    this.config = config;
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  get model(): string {
    return this.config.model;
  }

  get dimensions(): number {
    return this.config.dimensions;
  }

  get version(): string {
    return this.config.version;
  }

  /**
   * Embeds a list of texts, preserving input order.
   *
   * Returns vectors in the same order as `input` regardless of how the work was
   * split into batches - a reordering bug here would silently attach a chunk to
   * another file's vector, which is far worse than an outright failure.
   */
  async embedAll(input: string[], signal?: AbortSignal): Promise<number[][]> {
    if (input.length === 0) return [];

    const results: number[][] = new Array(input.length);
    let cursor = 0;

    while (cursor < input.length) {
      const batch = input.slice(cursor, cursor + this.batchSize);
      const vectors = await this.embedBatch(batch, signal);

      for (let i = 0; i < vectors.length; i += 1) {
        results[cursor + i] = vectors[i] as number[];
      }
      cursor += batch.length;
    }

    return results;
  }

  private async embedBatch(input: string[], signal?: AbortSignal): Promise<number[][]> {
    let lastError: unknown;
    let attempts = TRANSIENT_ATTEMPTS;

    for (let attempt = 1; attempt <= RATE_LIMIT_ATTEMPTS; attempt += 1) {
      try {
        return await this.request(input, signal);
      } catch (error) {
        lastError = error;

        // A malformed request will never succeed on retry. Network and timeout faults
        // are not `EmbeddingProviderError` and are always worth another attempt.
        if (error instanceof EmbeddingProviderError && !error.providerRetryable) throw error;

        // A rate limit gets more patience than a transient blip, so the budget
        // widens once the first 429 is seen rather than being fixed up front.
        if (error instanceof EmbeddingProviderError && error.rateLimited) {
          attempts = RATE_LIMIT_ATTEMPTS;
        }
        if (attempt >= attempts) break;

        await sleep(backoffMs(error, attempt), signal);
      }
    }

    throw lastError instanceof AppError
      ? lastError
      : new AppError("PROVIDER_ERROR", { logReason: "embedding request failed" });
  }

  private async request(input: string[], signal?: AbortSignal): Promise<number[][]> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    const response = await this.fetcher(`${this.config.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.config.model,
        // Sent explicitly: see the note at the top of this file.
        dimensions: this.config.dimensions,
        input,
      }),
      signal: combined,
    });

    if (!response.ok) {
      const detail = await safeText(response);
      const rateLimited = response.status === 429;
      throw new EmbeddingProviderError(`The embedding provider returned ${response.status}.`, {
        logReason: `embeddings HTTP ${response.status}: ${detail.slice(0, 200)}`,
        retryable: rateLimited || response.status >= 500,
        rateLimited,
        retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
      });
    }

    const payload = (await response.json()) as {
      data?: { embedding?: number[]; index?: number }[];
      error?: { message?: string };
    };

    if (payload.error) {
      throw new EmbeddingProviderError("The embedding provider rejected the request.", {
        logReason: `embeddings error: ${String(payload.error.message ?? "").slice(0, 200)}`,
        retryable: false,
      });
    }

    const data = payload.data ?? [];
    if (data.length !== input.length) {
      throw new EmbeddingProviderError("The embedding provider returned an unexpected count.", {
        logReason: `expected ${input.length} vectors, received ${data.length}`,
        retryable: false,
      });
    }

    // Order by the provider's `index` when present, rather than trusting array
    // position, then verify the width.
    const ordered = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    return ordered.map((item, position) => {
      const vector = item.embedding;
      if (!Array.isArray(vector)) {
        throw new EmbeddingProviderError("The embedding provider returned no vector.", {
          logReason: `missing embedding at position ${position}`,
          retryable: false,
        });
      }
      if (vector.length !== this.config.dimensions) {
        throw new EmbeddingProviderError("The embedding width does not match the database.", {
          logReason:
            `model "${this.config.model}" returned ${vector.length} dimensions but ` +
            `EMBEDDING_DIMENSIONS is ${this.config.dimensions}`,
          retryable: false,
        });
      }
      return vector;
    });
  }
}

/**
 * How long to wait before attempt N+1.
 *
 * A provider that told us when to come back is believed: `Retry-After` is the
 * provider's own statement about its window, and guessing against it is how a
 * retry loop turns into a ban. Otherwise the delay doubles from a floor chosen
 * by failure kind, with jitter so concurrent workers do not resynchronise into
 * a thundering herd on the same window boundary.
 */
function backoffMs(error: unknown, attempt: number): number {
  if (error instanceof EmbeddingProviderError && error.retryAfterSeconds !== undefined) {
    return Math.min(error.retryAfterSeconds * 1_000, MAX_BACKOFF_MS);
  }

  const rateLimited = error instanceof EmbeddingProviderError && error.rateLimited;
  const base = rateLimited ? RATE_LIMIT_BASE_DELAY_MS : TRANSIENT_BASE_DELAY_MS;
  const exponential = base * 2 ** (attempt - 1);
  const capped = Math.min(exponential, MAX_BACKOFF_MS);
  // Up to +25% jitter.
  return Math.round(capped * (1 + Math.random() * 0.25));
}

/** Waits, but stops immediately if the caller cancels. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** `Retry-After` in seconds, or an HTTP date. Unparseable values are ignored. */
export function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) return undefined;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);

  const when = Date.parse(header);
  if (Number.isNaN(when)) return undefined;
  return Math.max(0, Math.ceil((when - Date.now()) / 1000));
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

/** Postgres vector literal, e.g. `[0.1,0.2]`. */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

export { logger };
