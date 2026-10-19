/**
 * GitHub REST API client.
 *
 * Design constraints that matter:
 *
 *  - **No SSRF surface.** The base URL is a constant. Callers pass a path built
 *    from already-validated identifiers; there is no way to make this client
 *    fetch an arbitrary URL.
 *  - **Bounded retries with jitter.** Only transient failures are retried -
 *    5xx, network errors and exhausted rate limits. 401/403/404/422 are
 *    permanent and are never retried, because retrying a permission error just
 *    burns the rate limit.
 *  - **Rate limits are respected, not discovered the hard way.** The
 *    `x-ratelimit-*` headers are surfaced so the caller can report a real
 *    `Retry-After` instead of a generic 429.
 *  - **Conditional requests.** ETags are threaded through so re-reading an
 *    unchanged file costs a 304 instead of a full body, and does not count
 *    against the rate limit.
 *  - **Tokens never reach a log or an error message.**
 */

import { AppError } from "../../core/errors";
import { logger } from "../../core/logger";
import { assertBranch, assertOwner, assertRepo } from "./identifiers";

const API_BASE = "https://api.github.com";
const API_VERSION = "2022-11-28";

/**
 * Hosts a GitHub credential may be sent to.
 *
 * `api.github.com` is the only one used in practice; the GitHub Enterprise
 * suffix is allowed because `baseUrl` is configurable for self-hosted GitHub.
 * Anything else is refused rather than trusted.
 */
const GITHUB_API_HOST = /^api\.github\.com$/i;
const GITHUB_ENTERPRISE_API_HOST = /\.ghe\.[A-Za-z0-9.-]+$/i;

export function isGitHubHost(hostname: string): boolean {
  return GITHUB_API_HOST.test(hostname) || GITHUB_ENTERPRISE_API_HOST.test(hostname);
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 8_000;

/** Status codes worth retrying: transient server-side or transport failures. */
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);

export interface GitHubRateLimit {
  limit: number;
  remaining: number;
  resetEpochSeconds: number;
  resource: string;
}

export interface LinkHeader {
  next?: string | undefined;
  last?: string | undefined;
  first?: string | undefined;
  prev?: string | undefined;
}

export interface GitHubResponse<T> {
  /** `null` when GitHub answered 304 Not Modified. */
  data: T | null;
  status: number;
  etag: string | null;
  links: LinkHeader;
  rateLimit: GitHubRateLimit | null;
}

export interface RequestOptions {
  token?: string | undefined;
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
  etag?: string | null;
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
  /** Set false for requests that must not consume retry budget (e.g. writes). */
  retry?: boolean | undefined;
  accept?: string | undefined;
}

export interface GitHubClientOptions {
  fetcher?: typeof fetch;
  baseUrl?: string;
  maxAttempts?: number;
  timeoutMs?: number;
}

export class GitHubClient {
  private readonly fetcher: typeof fetch;
  private readonly baseUrl: string;
  private readonly maxAttempts: number;
  private readonly timeoutMs: number;

  constructor(options: GitHubClientOptions = {}) {
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
    this.baseUrl = (options.baseUrl ?? API_BASE).replace(/\/+$/, "");
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  // -------------------------------------------------------------------------
  // Repositories
  // -------------------------------------------------------------------------

  async getRepository(owner: string, repo: string, options: RequestOptions = {}) {
    return this.request<GitHubRepository>(
      `/repos/${encodeURIComponent(assertOwner(owner))}/${encodeURIComponent(assertRepo(repo))}`,
      options,
    );
  }

  /** Repositories the authenticated user can see. */
  async listUserRepositories(
    options: RequestOptions & { page?: number; perPage?: number; sort?: "updated" } = {},
  ) {
    const params = new URLSearchParams({
      per_page: String(Math.min(options.perPage ?? 30, 100)),
      sort: options.sort ?? "updated",
      affiliation: "owner,collaborator,organization_member",
    });
    if (options.page) params.set("page", String(options.page));
    return this.request<GitHubRepository[]>(`/user/repos?${params}`, options);
  }

  async listBranches(
    owner: string,
    repo: string,
    options: RequestOptions & { page?: number; perPage?: number } = {},
  ) {
    const params = new URLSearchParams({ per_page: String(Math.min(options.perPage ?? 100, 100)) });
    if (options.page) params.set("page", String(options.page));
    return this.request<GitHubBranch[]>(
      `/repos/${encodeURIComponent(assertOwner(owner))}/${encodeURIComponent(assertRepo(repo))}/branches?${params}`,
      options,
    );
  }

  /** Resolves a branch to the commit SHA that would be indexed. */
  async getBranchCommitSha(
    owner: string,
    repo: string,
    branch: string,
    options: RequestOptions = {},
  ) {
    const ref = encodeURIComponent(assertBranch(branch));
    const path = `/repos/${encodeURIComponent(assertOwner(owner))}/${encodeURIComponent(assertRepo(repo))}/commits/${ref}`;
    const response = await this.request<GitHubCommit>(path, options);
    if (!response.data) {
      throw new AppError("GITHUB_REPO_NOT_FOUND", { logReason: "branch ref not found" });
    }
    return response.data.sha;
  }

  /**
   * The recursive git tree for a commit.
   *
   * One or two calls covers an entire repository, which is why ingestion uses
   * this rather than walking the contents API directory by directory.
   *
   * GitHub truncates very large trees and sets `truncated: true`; the caller
   * must treat that as a hard limit rather than silently indexing a partial
   * repository and calling it complete.
   */
  async getTree(owner: string, repo: string, commitSha: string, options: RequestOptions = {}) {
    const path = `/repos/${encodeURIComponent(assertOwner(owner))}/${encodeURIComponent(assertRepo(repo))}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`;
    return this.request<GitHubTree>(path, options);
  }

  /** A single file's contents as a blob. */
  async getBlob(owner: string, repo: string, blobSha: string, options: RequestOptions = {}) {
    const path = `/repos/${encodeURIComponent(assertOwner(owner))}/${encodeURIComponent(assertRepo(repo))}/git/blobs/${encodeURIComponent(blobSha)}`;
    return this.request<GitHubBlob>(path, options);
  }

  // -------------------------------------------------------------------------
  // Pagination
  // -------------------------------------------------------------------------

  /**
   * Walks paginated collections. Stops at `maxPages` so a repository with an
   * unexpectedly large collection cannot exhaust the rate limit or memory.
   */
  async *paginate<T>(
    path: string,
    options: RequestOptions & { perPage?: number; maxPages?: number } = {},
  ): AsyncGenerator<T[], void, undefined> {
    const perPage = Math.min(options.perPage ?? 100, 100);
    const maxPages = options.maxPages ?? 10;
    // Only the first request needs the page size appended. A `next` link from
    // GitHub already carries `per_page` and `page`, and appending them again
    // produces duplicate query parameters that GitHub silently misreads.
    let next: string | null = `${path}${path.includes("?") ? "&" : "?"}per_page=${perPage}`;
    let page = 0;

    while (next !== null && page < maxPages) {
      page += 1;
      const response: GitHubResponse<T[]> = await this.request<T[]>(next, options);
      if (!response.data || response.data.length === 0) return;
      yield response.data;
      next = response.links.next ?? null;
    }
  }

  // -------------------------------------------------------------------------
  // Transport
  // -------------------------------------------------------------------------

  async request<T>(path: string, options: RequestOptions = {}): Promise<GitHubResponse<T>> {
    const attempts = options.retry === false ? 1 : this.maxAttempts;
    let lastError: unknown;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await this.attempt<T>(path, options, attempt);
        if (response.ok) return response.result;
        lastError = response.error;
        if (!response.retryable) break;
        // Never sleep after the final attempt: it only delays the error the
        // caller is about to receive.
        if (attempt < attempts) {
          await delay(this.backoffMs(attempt, response.retryAfterSeconds));
        }
      } catch (error) {
        lastError = error;
        if (error instanceof AppError && !isTransient(error)) break;
        if (attempt < attempts) await delay(this.backoffMs(attempt, undefined));
      }
    }

    throw toAppError(lastError);
  }

  private async attempt<T>(
    path: string,
    options: RequestOptions,
    attempt: number,
  ): Promise<
    | { ok: true; result: GitHubResponse<T> }
    | { ok: false; error: AppError; retryable: boolean; retryAfterSeconds: number | undefined }
  > {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? this.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

    const headers: Record<string, string> = {
      Accept: options.accept ?? "application/vnd.github+json",
      "X-GitHub-Api-Version": API_VERSION,
      "User-Agent": "RepoChat",
    };
    const url = `${this.baseUrl}${path}`;

    // A credential is only ever attached to GitHub itself. `baseUrl` is
    // configurable for tests and for GitHub Enterprise, so this is checked
    // rather than assumed: a misconfigured base URL must not become a way to
    // mail a token - or a caller's OAuth token - to a third party.
    if (options.token && !isGitHubHost(new URL(url).hostname)) {
      throw new AppError("INTERNAL_ERROR", {
        logReason: `refusing to send a GitHub credential to a non-GitHub host`,
      });
    }

    if (options.token) headers["Authorization"] = `Bearer ${options.token}`;
    if (options.etag) headers["If-None-Match"] = options.etag;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    const method = options.method ?? "GET";
    const response = await this.fetcher(url, {
      method,
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal,
    });

    const rateLimit = parseRateLimit(response.headers);
    const etag = response.headers.get("etag");
    const links = parseLinkHeader(response.headers.get("link"));

    if (response.status === 304) {
      return { ok: true, result: { data: null, status: 304, etag, links, rateLimit } };
    }

    if (response.ok) {
      return {
        ok: true,
        result: {
          data: (await response.json()) as T,
          status: response.status,
          etag,
          links,
          rateLimit,
        },
      };
    }

    return { ok: false, ...classifyFailure(response, rateLimit, attempt) };
  }

  private backoffMs(attempt: number, retryAfterSeconds: number | undefined): number {
    if (retryAfterSeconds !== undefined) {
      return Math.min(retryAfterSeconds * 1000, MAX_BACKOFF_MS);
    }
    const exponential = Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
    // Full jitter, so concurrent workers do not retry in lockstep.
    return Math.random() * exponential;
  }
}

// ---------------------------------------------------------------------------
// Response classification
// ---------------------------------------------------------------------------

function classifyFailure(
  response: Response,
  rateLimit: GitHubRateLimit | null,
  attempt: number,
): { error: AppError; retryable: boolean; retryAfterSeconds: number | undefined } {
  const status = response.status;
  const retryAfterHeader = response.headers.get("retry-after");
  const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : undefined;

  const rateExhausted =
    rateLimit !== null && rateLimit.remaining <= 0 && (status === 403 || status === 429);

  if (rateExhausted || status === 429) {
    const waitUntil = rateLimit ? rateLimit.resetEpochSeconds * 1000 - Date.now() : undefined;
    const retryAfter =
      retryAfterSeconds ?? (waitUntil !== undefined ? Math.ceil(waitUntil / 1000) : 60);
    return {
      error: new AppError("GITHUB_RATE_LIMITED", {
        retryAfterSeconds: Math.max(retryAfter, 1),
        logReason: `rate limit exhausted on attempt ${attempt}`,
      }),
      retryable: true,
      retryAfterSeconds: Math.max(retryAfter, 1),
    };
  }

  switch (status) {
    case 401:
      return {
        error: new AppError("GITHUB_AUTH_FAILED", {
          logReason: "401 from GitHub; the stored token is invalid or expired",
        }),
        retryable: false,
        retryAfterSeconds: undefined,
      };
    case 403:
      return {
        error: new AppError("GITHUB_PERMISSION_DENIED", {
          logReason: "403 from GitHub without an exhausted rate limit",
        }),
        retryable: false,
        retryAfterSeconds: undefined,
      };
    case 404:
      return {
        error: new AppError("GITHUB_REPO_NOT_FOUND", {
          logReason: "404 from GitHub; the repository, branch or file does not exist",
        }),
        retryable: false,
        retryAfterSeconds: undefined,
      };
    case 422:
      return {
        error: new AppError("VALIDATION_FAILED", {
          logReason: "422 from GitHub; the request was rejected as invalid",
        }),
        retryable: false,
        retryAfterSeconds: undefined,
      };
    default:
      if (RETRYABLE_STATUS.has(status)) {
        return {
          error: new AppError("PROVIDER_ERROR", {
            logReason: `GitHub returned ${status} on attempt ${attempt}`,
          }),
          retryable: true,
          retryAfterSeconds: undefined,
        };
      }
      return {
        error: new AppError("PROVIDER_ERROR", {
          logReason: `unexpected GitHub status ${status}`,
        }),
        retryable: false,
        retryAfterSeconds: undefined,
      };
  }
}

function isTransient(error: unknown): boolean {
  if (error instanceof AppError) {
    return error.code === "PROVIDER_ERROR" || error.code === "GITHUB_RATE_LIMITED";
  }
  // A transport-level failure (DNS, socket reset, abort) is worth one more try.
  return error instanceof TypeError || (error instanceof Error && error.name === "AbortError");
}

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Error && error.name === "AbortError") {
    return new AppError("PROVIDER_TIMEOUT", {
      logReason: "GitHub request timed out",
      cause: error,
    });
  }
  logger.warn("github.transport_failure", {
    reason: error instanceof Error ? error.message : "unknown",
  });
  return new AppError("PROVIDER_ERROR", { logReason: "GitHub transport failure", cause: error });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Header parsing
// ---------------------------------------------------------------------------

export function parseRateLimit(headers: Headers): GitHubRateLimit | null {
  const limit = headers.get("x-ratelimit-limit");
  const remaining = headers.get("x-ratelimit-remaining");
  if (limit === null || remaining === null) return null;
  return {
    limit: Number(limit),
    remaining: Number(remaining),
    resetEpochSeconds: Number(headers.get("x-ratelimit-reset") ?? 0),
    resource: headers.get("x-ratelimit-resource") ?? "core",
  };
}

/**
 * Parses RFC 8288 `Link`. `next` is reduced to its path so a malicious or
 * confused `next` cannot redirect the client off `api.github.com`.
 */
export function parseLinkHeader(header: string | null): LinkHeader {
  if (!header) return {};
  const links: LinkHeader = {};
  for (const part of header.split(",")) {
    const match = /<([^>]+)>\s*;\s*rel="([^"]+)"/.exec(part.trim());
    if (!match) continue;
    const url = match[1];
    const rel = match[2];
    if (!url || !rel) continue;
    // Keep only same-origin API paths.
    const path = toApiPath(url);
    if (!path) continue;
    if (rel === "next") links.next = path;
    else if (rel === "last") links.last = path;
    else if (rel === "first") links.first = path;
    else if (rel === "prev") links.prev = path;
  }
  return links;
}

function toApiPath(url: string): string | null {
  try {
    const parsed = new URL(url, API_BASE);
    if (parsed.origin !== API_BASE) return null;
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Response shapes (only the fields this backend actually uses)
// ---------------------------------------------------------------------------

export interface GitHubRepository {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  description: string | null;
  default_branch: string;
  owner: { login: string; id: number; type: string };
  pushed_at: string | null;
  updated_at: string | null;
  archived: boolean;
  fork: boolean;
}

export interface GitHubBranch {
  name: string;
  commit: { sha: string; url: string };
  protected: boolean;
}

export interface GitHubCommit {
  sha: string;
  commit: { message: string; author: { name: string; date: string } | null };
}

/** Entry in a recursive git tree. */
export interface GitHubTreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
  url?: string;
}

export interface GitHubTree {
  sha: string;
  /** True when GitHub truncated the tree; the result is incomplete. */
  truncated: boolean;
  tree: GitHubTreeEntry[];
}

export interface GitHubBlob {
  sha: string;
  size: number;
  encoding: "utf-8" | "base64" | "none";
  content: string;
}
