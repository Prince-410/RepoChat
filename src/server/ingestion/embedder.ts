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
const MAX_ATTEMPTS = 3;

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
  constructor(message: string, options: { logReason: string; retryable?: boolean }) {
    super(options.retryable === false ? "PROVIDER_ERROR" : "PROVIDER_ERROR", {
      message,
      logReason: options.logReason,
    });
    this.name = "EmbeddingProviderError";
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

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        return await this.request(input, signal);
      } catch (error) {
        lastError = error;
        // A bad request will never succeed on retry.
        if (error instanceof EmbeddingProviderError && !isRetryable(error)) throw error;
        if (attempt < MAX_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
        }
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
      const retryable = response.status === 429 || response.status >= 500;
      throw new EmbeddingProviderError(`The embedding provider returned ${response.status}.`, {
        logReason: `embeddings HTTP ${response.status}: ${detail.slice(0, 200)}`,
        retryable,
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

function isRetryable(error: AppError): boolean {
  return error.status === 429 || error.status >= 500;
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
