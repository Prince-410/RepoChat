// @vitest-environment node
/**
 * Streaming transport tests.
 *
 * The SSE reader is the one place where a partial response could be mistaken
 * for a complete one, so these tests cover the cases that would silently
 * corrupt an answer: frames split across reads, `[DONE]` and keep-alive frames,
 * and a stream that ends without producing anything.
 */

import { describe, expect, it, vi } from "vitest";

import { AppError } from "../core/errors";
import { extractDelta, LlmClient, type ChatMessage } from "./provider";

const MESSAGES: ChatMessage[] = [{ role: "user", content: "hello" }];

const CONFIG = {
  baseUrl: "https://provider.test/v1",
  apiKey: "test-key",
  model: "test-model",
};

/** Builds a fetch that returns the given SSE body, optionally in chunks. */
function sseFetcher(frames: string[], chunkSize = frames.join("").length) {
  const body = frames.join("");
  const bytes = new TextEncoder().encode(body);
  const fetcher = vi.fn(async () => {
    let offset = 0;
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.length) {
            controller.close();
            return;
          }
          controller.enqueue(bytes.slice(offset, offset + chunkSize));
          offset += chunkSize;
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  });
  return fetcher as unknown as typeof fetch;
}

describe("extractDelta", () => {
  it("reads an OpenAI-style choices delta", () => {
    expect(extractDelta('data: {"choices":[{"delta":{"content":"Hel"}}]}')).toBe("Hel");
  });

  it("reads a full message payload", () => {
    expect(extractDelta('data: {"choices":[{"message":{"content":"Hi"}}]}')).toBe("Hi");
  });

  it("ignores the terminator frame", () => {
    expect(extractDelta("data: [DONE]")).toBeUndefined();
  });

  it("ignores comments and keep-alives", () => {
    expect(extractDelta(": ping")).toBeUndefined();
    expect(extractDelta("data: ")).toBeUndefined();
  });

  it("ignores usage-only frames with no content", () => {
    expect(extractDelta('data: {"choices":[{"delta":{}}]}')).toBeUndefined();
  });

  it("survives a malformed frame rather than throwing", () => {
    expect(extractDelta("data: {not json")).toBeUndefined();
  });

  it("joins multi-line data fields", () => {
    expect(extractDelta('data: {"choices":\ndata: [{"delta":{"content":"x"}}]}')).toBe("x");
  });
});

describe("LlmClient.complete", () => {
  it("retries a transient 5xx and returns the successful completion", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: "recovered" } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    const client = new LlmClient(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    const result = await client.complete(MESSAGES);

    expect(result.text).toBe("recovered");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("classifies a persistent 5xx as PROVIDER_UNAVAILABLE after retrying", async () => {
    const fetcher = vi.fn(async () => new Response("unavailable", { status: 503 }));
    const client = new LlmClient(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    await expect(client.complete(MESSAGES)).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not retry a rejected credential", async () => {
    const fetcher = vi.fn(async () => new Response("nope", { status: 401 }));
    const client = new LlmClient(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    await expect(client.complete(MESSAGES)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("LlmClient.stream", () => {
  it("accumulates deltas and returns the complete text", async () => {
    const client = new LlmClient(CONFIG, {
      fetcher: sseFetcher([
        'data: {"choices":[{"delta":{"content":"{\\"answer\\":"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"\\"done\\"}"}}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    });

    const seen: string[] = [];
    const result = await client.stream(MESSAGES, (delta) => seen.push(delta));

    expect(seen).toEqual(['{"answer":', '"done"}']);
    expect(result.text).toBe('{"answer":"done"}');
    expect(result.model).toBe("test-model");
  });

  it("reassembles frames split across reads", async () => {
    // One character at a time: the boundary lands mid-frame every time.
    const client = new LlmClient(CONFIG, {
      fetcher: sseFetcher(['data: {"choices":[{"delta":{"content":"split"}}]}\n\n'], 1),
    });

    const result = await client.stream(MESSAGES, () => undefined);
    expect(result.text).toBe("split");
  });

  it("requests an SSE response", async () => {
    const fetcher = sseFetcher(['data: {"choices":[{"delta":{"content":"x"}}]}\n\n']);
    const client = new LlmClient(CONFIG, { fetcher });

    await client.stream(MESSAGES, () => undefined);

    const [, init] = (fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    const headers = (init as RequestInit).headers as Record<string, string>;
    const accept = Object.entries(headers).find(([k]) => k.toLowerCase() === "accept")?.[1];
    expect(accept).toBe("text/event-stream");
    expect(JSON.parse((init as RequestInit).body as string).stream).toBe(true);
  });

  it("fails rather than returning an empty answer", async () => {
    // A stream that closes with no content must not become an answer the caller
    // would then parse and "verify" as if it were real.
    const client = new LlmClient(CONFIG, { fetcher: sseFetcher(["data: [DONE]\n\n"]) });

    await expect(client.stream(MESSAGES, () => undefined)).rejects.toThrow(AppError);
  });

  it("reports an abort as an interruption, not a provider fault", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });

    const client = new LlmClient(CONFIG, { fetcher: fetcher as unknown as typeof fetch });

    await expect(
      client.stream(MESSAGES, () => undefined, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: "STREAM_INTERRUPTED" });
  });

  it("surfaces a provider error status", async () => {
    const client = new LlmClient(CONFIG, {
      fetcher: (async () => new Response("nope", { status: 401 })) as unknown as typeof fetch,
    });

    await expect(client.stream(MESSAGES, () => undefined)).rejects.toBeInstanceOf(AppError);
  });
});
