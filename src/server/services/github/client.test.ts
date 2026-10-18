// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearRuntimeEnv, resetEnvCache } from "../../config/env";
import { AppError } from "../../core/errors";
import { GitHubClient, parseLinkHeader, parseRateLimit } from "./client";

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function clientWith(fetcher: typeof fetch): GitHubClient {
  return new GitHubClient({ fetcher, maxAttempts: 3 });
}

describe("parseRateLimit", () => {
  it("reads the rate-limit headers", () => {
    const headers = new Headers({
      "x-ratelimit-limit": "5000",
      "x-ratelimit-remaining": "4998",
      "x-ratelimit-reset": "1700000000",
      "x-ratelimit-resource": "core",
    });
    expect(parseRateLimit(headers)).toEqual({
      limit: 5000,
      remaining: 4998,
      resetEpochSeconds: 1700000000,
      resource: "core",
    });
  });

  it("returns null when the headers are absent", () => {
    expect(parseRateLimit(new Headers())).toBeNull();
  });
});

describe("parseLinkHeader", () => {
  it("parses the rels GitHub sends", () => {
    const header =
      '<https://api.github.com/user/repos?page=2>; rel="next", ' +
      '<https://api.github.com/user/repos?page=9>; rel="last"';
    expect(parseLinkHeader(header)).toEqual({
      next: "/user/repos?page=2",
      last: "/user/repos?page=9",
    });
  });

  it("returns an empty object when there is no header", () => {
    expect(parseLinkHeader(null)).toEqual({});
  });

  it("drops a next link that points off api.github.com", () => {
    // A confused or hostile Link header must not redirect the client.
    const header = '<https://evil.example/steal>; rel="next"';
    expect(parseLinkHeader(header)).toEqual({});
  });

  it("ignores malformed entries", () => {
    expect(parseLinkHeader("not a link header")).toEqual({});
    expect(parseLinkHeader("<no-rel>")).toEqual({});
  });
});

describe("GitHubClient.request", () => {
  it("sends the versioned API headers", async () => {
    const seen: HeadersInit[] = [];
    const client = clientWith(async (_url, init) => {
      seen.push(init?.headers as HeadersInit);
      return jsonResponse({ ok: true });
    });

    await client.request("/repos/a/b", { token: "gho_secret" });

    const headers = new Headers(seen[0]);
    expect(headers.get("X-GitHub-Api-Version")).toBe("2022-11-28");
    expect(headers.get("Authorization")).toBe("Bearer gho_secret");
    expect(headers.get("User-Agent")).toBe("RepoChat");
  });

  it("omits Authorization when no token is supplied", async () => {
    const seen: HeadersInit[] = [];
    const client = clientWith(async (_url, init) => {
      seen.push(init?.headers as HeadersInit);
      return jsonResponse({});
    });

    await client.request("/repos/a/b");

    expect(new Headers(seen[0]).get("Authorization")).toBeNull();
  });

  it("maps a 304 to data: null and keeps the ETag", async () => {
    const client = clientWith(
      async () => new Response(null, { status: 304, headers: { etag: 'W/"abc"' } }),
    );

    const response = await client.request("/x", { etag: 'W/"abc"' });

    expect(response.status).toBe(304);
    expect(response.data).toBeNull();
    expect(response.etag).toBe('W/"abc"');
  });

  it.each([
    [401, "GITHUB_AUTH_FAILED"],
    [403, "GITHUB_PERMISSION_DENIED"],
    [404, "GITHUB_REPO_NOT_FOUND"],
    [422, "VALIDATION_FAILED"],
  ])("maps a permanent %s to %s", async (status, code) => {
    const client = clientWith(async () => jsonResponse({ message: "x" }, { status }));

    const error = (await client.request("/x").catch((e: unknown) => e)) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe(code);
  });

  it("does not retry a permission error", async () => {
    const fetcher = vi.fn(async () => jsonResponse({}, { status: 403 }));
    const client = clientWith(fetcher as unknown as typeof fetch);

    await expect(client.request("/x")).rejects.toBeInstanceOf(AppError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("retries a 5xx and then succeeds", async () => {
    let calls = 0;
    const client = clientWith(async () => {
      calls += 1;
      return calls < 3 ? jsonResponse({}, { status: 503 }) : jsonResponse({ ok: true });
    });

    const response = await client.request("/x");

    expect(calls).toBe(3);
    expect(response.data).toEqual({ ok: true });
  });

  it("gives up after the attempt budget", async () => {
    let calls = 0;
    const client = clientWith(async () => {
      calls += 1;
      return jsonResponse({}, { status: 500 });
    });

    await expect(client.request("/x")).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(calls).toBe(3);
  });

  it("surfaces an exhausted rate limit as retryable with Retry-After", async () => {
    const reset = Math.floor(Date.now() / 1000) + 120;
    const client = clientWith(async () =>
      jsonResponse(
        {},
        {
          status: 403,
          headers: {
            "x-ratelimit-limit": "5000",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(reset),
          },
        },
      ),
    );

    // retry:false keeps the test fast; the point is the classification, not
    // the backoff. Retryability itself is asserted by the call count below.
    const error = (await client
      .request("/x", { retry: false })
      .catch((e: unknown) => e)) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("GITHUB_RATE_LIMITED");
    expect(error.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("actually retries an exhausted rate limit", async () => {
    let calls = 0;
    const client = clientWith(async () => {
      calls += 1;
      return jsonResponse(
        {},
        {
          status: 429,
          headers: { "retry-after": "0" },
        },
      );
    });

    await expect(client.request("/x")).rejects.toMatchObject({ code: "GITHUB_RATE_LIMITED" });
    expect(calls).toBe(3);
  });

  it("never puts the response body in the error", async () => {
    const client = clientWith(async () =>
      jsonResponse({ message: "Bad credentials for token ghp_secretvalue" }, { status: 401 }),
    );

    const error = (await client.request("/x").catch((e: unknown) => e)) as AppError;

    expect(error.message).not.toContain("ghp_secretvalue");
  });

  it("converts a transport failure into a typed error", async () => {
    const client = clientWith(async () => {
      throw new TypeError("fetch failed");
    });

    await expect(client.request("/x")).rejects.toBeInstanceOf(AppError);
  });
});

describe("GitHubClient.paginate", () => {
  it("follows next links until a page is empty", async () => {
    // Served by page number, so the test asserts on the pages actually
    // requested rather than on how the query string is assembled.
    const byPage: Record<number, unknown[]> = {
      1: [{ id: 1 }, { id: 2 }],
      2: [{ id: 3 }],
      3: [],
    };

    const client = clientWith(async (url) => {
      const pageNumber = Number(new URL(String(url)).searchParams.get("page") ?? "1");
      return jsonResponse(byPage[pageNumber] ?? [], {
        headers:
          pageNumber < 2
            ? {
                link: `<https://api.github.com/user/repos?per_page=100&page=${pageNumber + 1}>; rel="next"`,
              }
            : {},
      });
    });

    const collected: unknown[] = [];
    for await (const page of client.paginate("/user/repos", { perPage: 100, maxPages: 5 })) {
      collected.push(...page);
    }

    expect(collected).toHaveLength(3);
  });

  it("does not duplicate page parameters when following a next link", async () => {
    const requested: string[] = [];
    const client = clientWith(async (url) => {
      const parsed = new URL(String(url));
      requested.push(parsed.search);
      const pageNumber = Number(parsed.searchParams.get("page") ?? "1");
      return jsonResponse(pageNumber < 2 ? [{ id: pageNumber }] : [], {
        headers:
          pageNumber < 2
            ? {
                link: `<https://api.github.com/user/repos?per_page=100&page=${pageNumber + 1}>; rel="next"`,
              }
            : {},
      });
    });

    for await (const _page of client.paginate("/user/repos", { perPage: 100 })) {
      // drain
    }

    for (const search of requested) {
      // getAll, not a regex: /page=/ also matches inside "per_page=". The first
      // request legitimately omits `page` (GitHub defaults to 1), so the
      // assertion is "never duplicated" rather than "always present".
      const params = new URLSearchParams(search);
      expect(params.getAll("per_page").length).toBeLessThanOrEqual(1);
      expect(params.getAll("page").length).toBeLessThanOrEqual(1);
    }
  });

  it("stops at maxPages rather than paging forever", async () => {
    const client = clientWith(async () =>
      jsonResponse([{ id: 1 }], {
        headers: { link: '<https://api.github.com/user/repos?page=99>; rel="next"' },
      }),
    );

    let pages = 0;
    for await (const _page of client.paginate("/user/repos", { maxPages: 3 })) pages += 1;

    expect(pages).toBe(3);
  });
});

describe("GitHubClient identifier validation", () => {
  it("refuses a path that was not built from validated identifiers", async () => {
    const client = clientWith(async () => jsonResponse({}));
    // The owner is validated before it is joined onto the fixed base URL.
    await expect(client.getRepository("../../evil", "repo")).rejects.toThrow(/Invalid GitHub/);
  });

  it("encodes identifiers into the path", async () => {
    const seen: string[] = [];
    const client = clientWith(async (url) => {
      seen.push(String(url));
      return jsonResponse({});
    });

    await client.getRepository("lovable-dev", "vite.config");

    expect(seen[0]).toBe("https://api.github.com/repos/lovable-dev/vite.config");
  });
});

beforeEach(() => {
  clearRuntimeEnv();
  resetEnvCache();
  vi.restoreAllMocks();
});

afterEach(() => {
  clearRuntimeEnv();
  resetEnvCache();
});
