/**
 * LLM adapter.
 *
 * Targets any OpenAI-compatible `/chat/completions` endpoint. The provider key
 * is server-side only; nothing here is importable from a route file without
 * going through a dynamic import.
 *
 * Two properties matter more than features here:
 *
 *  - **Provider failures are typed.** A 429, a timeout and a malformed
 *    response are different problems with different user-facing messages, and
 *    conflating them produces misleading errors.
 *  - **Structured output is validated, not trusted.** The model returns JSON;
 *    it is parsed and checked before it reaches a citation.
 */

import { getServerEnv } from "../config/env";
import { AppError } from "../core/errors";

const DEFAULT_TIMEOUT_MS = 90_000;
const MAX_ATTEMPTS = 2;

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function readLlmConfig(): LlmConfig {
  const env = getServerEnv();
  if (!env.LLM_API_KEY) {
    throw new AppError("CONFIG_INVALID", {
      logReason: "LLM_API_KEY is not configured",
    });
  }
  return {
    baseUrl: env.LLM_BASE_URL.replace(/\/+$/, ""),
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL,
  };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompletionOptions {
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal | undefined;
  /** Ask the provider for a JSON object response, when supported. */
  jsonMode?: boolean;
}

export interface CompletionResult {
  text: string;
  model: string;
  latencyMs: number;
  promptTokens: number | undefined;
  completionTokens: number | undefined;
}

export class LlmClient {
  private readonly config: LlmConfig;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: LlmConfig, options: { fetcher?: typeof fetch; timeoutMs?: number } = {}) {
    this.config = config;
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  get model(): string {
    return this.config.model;
  }

  async complete(
    messages: ChatMessage[],
    options: CompletionOptions = {},
  ): Promise<CompletionResult> {
    const startedAt = Date.now();
    let lastError: unknown;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        return await this.request(messages, options, startedAt);
      } catch (error) {
        lastError = error;
        // A bad request or a missing key will not fix itself.
        if (!isRetryable(error) || attempt === MAX_ATTEMPTS) break;
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      }
    }

    throw lastError instanceof AppError
      ? lastError
      : new AppError("PROVIDER_ERROR", { logReason: "LLM request failed" });
  }

  private async request(
    messages: ChatMessage[],
    options: CompletionOptions,
    startedAt: number,
  ): Promise<CompletionResult> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

    const body: Record<string, unknown> = {
      model: this.config.model,
      messages,
      temperature: options.temperature ?? 0.1,
      // Near-zero temperature: answers should follow the retrieved code, not
      // the model's appetite for variety.
      max_tokens: options.maxTokens ?? 2000,
    };
    if (options.jsonMode) body["response_format"] = { type: "json_object" };

    let response: Response;
    try {
      response = await this.fetcher(`${this.config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (cause) {
      if (options.signal?.aborted) {
        throw new AppError("STREAM_INTERRUPTED", {
          message: "The request was cancelled.",
          logReason: "cancelled by caller",
          cause,
        });
      }
      throw new AppError("PROVIDER_TIMEOUT", {
        logReason: "LLM endpoint unreachable or timed out",
        cause,
      });
    }

    if (!response.ok) {
      throw classifyProviderError(response);
    }

    const payload = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
      model?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      error?: { message?: string };
    };

    if (payload.error) {
      throw new AppError("PROVIDER_ERROR", {
        logReason: `LLM error: ${String(payload.error.message ?? "").slice(0, 200)}`,
      });
    }

    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== "string" || text.trim() === "") {
      throw new AppError("PROVIDER_ERROR", {
        logReason: "LLM returned an empty completion",
      });
    }

    return {
      text,
      model: payload.model ?? this.config.model,
      latencyMs: Date.now() - startedAt,
      promptTokens: payload.usage?.prompt_tokens,
      completionTokens: payload.usage?.completion_tokens,
    };
  }
}

function classifyProviderError(response: Response): AppError {
  const detail = response.headers.get("content-type") ?? "";
  void detail;

  if (response.status === 401 || response.status === 403) {
    return new AppError("PROVIDER_ERROR", {
      logReason: `LLM provider rejected the credential (HTTP ${response.status})`,
    });
  }
  if (response.status === 429) {
    return new AppError("PROVIDER_RATE_LIMITED", {
      message: "The model provider rate limit was reached. Please try again shortly.",
      logReason: "LLM provider returned 429",
      retryAfterSeconds: Number(response.headers.get("retry-after") ?? "30") || 30,
    });
  }
  if (response.status === 400) {
    return new AppError("PROVIDER_ERROR", {
      logReason: `LLM provider rejected the request (HTTP 400)`,
    });
  }
  return new AppError("PROVIDER_ERROR", {
    logReason: `LLM provider returned HTTP ${response.status}`,
  });
}

function isRetryable(error: unknown): boolean {
  if (!(error instanceof AppError)) return false;
  return (
    error.code === "PROVIDER_TIMEOUT" ||
    error.code === "PROVIDER_UNAVAILABLE" ||
    error.code === "PROVIDER_RATE_LIMITED"
  );
}
