/**
 * The single client the UI uses to reach the backend.
 *
 * Centralizes, per the API contract:
 *  - base URL resolution and validation (never a hardcoded production origin)
 *  - the CSRF header every mutating request needs
 *  - error parsing into a typed `ApiError` that carries the server's code
 *  - cancellation via `AbortSignal`, so a stopped stream really stops
 *  - SSE decoding for streamed answers
 *
 * No token is ever stored here. Authentication is the HTTP-only session cookie
 * the server sets, which this module cannot read.
 */

import type {
  AskStreamEvent,
  Answer,
  ChatDetail,
  ChatSummary,
  EvidenceScore,
  FileContent,
  GitHubAccountSummary,
  GitHubRepositoryOption,
  GitHubStatus,
  IndexJob,
  Paginated,
  RepositoryStats,
  RepositorySummary,
  StoredMessage,
  TreeNode,
  AskAction,
} from "./types";

const CSRF_HEADER = "x-repochat-request";

/** The one request that is exempt from waiting for a session. See `ensureSessionReady`. */
const BOOTSTRAP_PATH = "/api/v1/session";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId: string | undefined;

  constructor(code: string, message: string, status: number, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.requestId = requestId;
  }

  /** True when retrying the same request later could plausibly succeed. */
  get retryable(): boolean {
    return (
      this.status === 0 ||
      this.status === 429 ||
      this.status >= 500 ||
      this.code === "PROVIDER_UNAVAILABLE"
    );
  }

  get isAborted(): boolean {
    return this.code === "ABORTED";
  }
}

/**
 * Resolves the API origin.
 *
 * Defaults to the empty string so requests are same-origin relative paths -
 * correct for the single-service deployment where TanStack Start serves both the
 * UI and `/api`. `VITE_API_BASE_URL` exists for a split deployment and is
 * validated at startup rather than trusted blindly.
 */
function resolveBaseUrl(): string {
  const configured = import.meta.env["VITE_API_BASE_URL"];
  if (!configured) return "";
  if (configured.startsWith("/")) return configured.replace(/\/+$/, "");
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("unsupported protocol");
    }
    // A production bundle must never talk to a plaintext origin.
    if (import.meta.env.PROD && url.protocol !== "https:") {
      throw new Error("http is not permitted in a production build");
    }
    return url.origin;
  } catch {
    console.warn(
      "[api] VITE_API_BASE_URL is not a valid absolute URL; falling back to same-origin requests.",
    );
    return "";
  }
}

export const API_BASE_URL = resolveBaseUrl();

export interface RequestOptions {
  signal?: AbortSignal | undefined;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
}

export interface StreamHandlers {
  onEvent: (event: AskStreamEvent) => void;
}

/** The account list the switcher renders, after any activate/remove action. */
export interface GitHubAccountsResponse {
  accounts: GitHubAccountSummary[];
  active_login: string | null;
  connected: boolean;
}

export interface GitHubAccountRemoval extends GitHubAccountsResponse {
  removed_repositories: number;
  removed_chats: number;
}

export interface GitHubDisconnectResponse extends GitHubAccountRemoval {
  disconnected: boolean;
  login: string | null;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof fetch;

  /**
   * In-flight or completed session bootstrap, shared by every caller.
   *
   * `null` means "not started"; a promise means every request waits on the same
   * one, so concurrent first calls cannot each mint a session. See
   * `ensureSessionReady` for why that matters.
   */
  private sessionReady: Promise<void> | null = null;

  constructor(options: { baseUrl?: string; fetcher?: typeof fetch } = {}) {
    this.baseUrl = options.baseUrl ?? API_BASE_URL;
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  }

  url(path: string): string {
    return `${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  }

  /**
   * Obtains a session cookie before any data-creating request is issued.
   *
   * A first-time visitor has no cookie, and a page that loads data fires several
   * calls at once. The server mints a session per cookie-less request and returns
   * a different `Set-Cookie` with each, so the browser keeps one and the rest of
   * the page's work lands in a session that no longer exists - a repository that
   * was created successfully but then 404s on every read.
   *
   * Serialising the *first* request through one shared call removes the race. The
   * cost is one extra request on a cold session and none afterwards, and it is
   * deliberately fail-open: if the bootstrap cannot complete, requests still go
   * out rather than leaving the page permanently blocked.
   */
  private async ensureSessionReady(): Promise<void> {
    this.sessionReady ??= (async () => {
      try {
        const response = await this.fetcher(this.url("/api/v1/session"), {
          method: "GET",
          headers: { accept: "application/json" },
          credentials: "include",
        });
        // Drain the body so the connection is reusable.
        await response.text();
      } catch {
        // No session available. Not fatal - the request below will mint one,
        // which is the old behaviour, so this is strictly no worse.
      }
    })();
    return this.sessionReady;
  }

  /** Forgets the bootstrap, so the next request establishes a session again. */
  resetSession(): void {
    this.sessionReady = null;
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    // The bootstrap is itself a request; it must not wait on itself.
    if (path !== BOOTSTRAP_PATH) await this.ensureSessionReady();

    const method = options.method ?? "GET";
    const headers: Record<string, string> = { accept: "application/json" };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    // A custom header forces a CORS preflight, which a cross-site form post
    // cannot trigger - this is the browser half of the CSRF defence.
    if (method !== "GET") headers[CSRF_HEADER] = "1";

    let response: Response;
    try {
      response = await this.fetcher(this.url(path), {
        method,
        headers,
        credentials: "include",
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (cause) {
      if (options.signal?.aborted) {
        throw new ApiError("ABORTED", "The request was cancelled.", 0);
      }
      throw new ApiError(
        "NETWORK_ERROR",
        "Could not reach the server. Check your connection and try again.",
        0,
      );
    }

    return this.parse<T>(response);
  }

  private async parse<T>(response: Response): Promise<T> {
    const requestId = response.headers.get("x-request-id") ?? undefined;
    const text = await response.text();

    let payload: unknown;
    try {
      payload = text ? JSON.parse(text) : undefined;
    } catch {
      payload = undefined;
    }

    if (!response.ok) {
      const envelope = payload as { error?: { code?: string; message?: string } } | undefined;
      throw new ApiError(
        envelope?.error?.code ?? "UNKNOWN",
        envelope?.error?.message ?? `Request failed with status ${response.status}.`,
        response.status,
        requestId,
      );
    }

    if (response.status === 204) return undefined as T;
    return payload as T;
  }

  /**
   * Consumes a Server-Sent Events stream. Throws `ApiError` with code
   * `ABORTED` if the caller's signal fires, which is what lets the UI
   * distinguish "user pressed stop" from "the request failed".
   */
  async stream(
    path: string,
    body: unknown,
    handlers: StreamHandlers,
    signal?: AbortSignal,
  ): Promise<void> {
    // A stream creates a message, so it must not race the session bootstrap
    // for the same reason `request` waits.
    await this.ensureSessionReady();

    let response: Response;
    try {
      response = await this.fetcher(this.url(path), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          [CSRF_HEADER]: "1",
        },
        credentials: "include",
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    } catch {
      throw signal?.aborted
        ? new ApiError("ABORTED", "The request was cancelled.", 0)
        : new ApiError("NETWORK_ERROR", "Could not reach the server.", 0);
    }

    // `parse` raises a typed ApiError carrying the server's error code.
    if (!response.ok) await this.parse(response);
    if (!response.ok || !response.body) {
      throw new ApiError(
        "STREAM_UNAVAILABLE",
        "The server did not return a stream.",
        response.status,
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        // SSE frames are separated by a blank line. A partial trailing frame
        // stays in the buffer until the rest arrives.
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const event = parseSseFrame(frame);
          if (event) handlers.onEvent(event);
          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
      throw signal?.aborted
        ? new ApiError("ABORTED", "The response was interrupted.", 0)
        : new ApiError(
            "STREAM_INTERRUPTED",
            "The connection dropped mid-response. The partial answer was not saved.",
            0,
          );
    } finally {
      reader.releaseLock();
    }
  }

  // -------------------------------------------------------------------------
  // Health
  // -------------------------------------------------------------------------
  health = {
    live: (signal?: AbortSignal) =>
      this.request<{ status: string }>("/api/v1/health/live", { signal }),
    ready: (signal?: AbortSignal) =>
      this.request<{
        status: string;
        database?: string;
        issues: { feature: string; variables: string[]; message: string }[];
      }>("/api/v1/health/ready", { signal }),
  };

  // -------------------------------------------------------------------------
  // Repositories
  // -------------------------------------------------------------------------
  repositories = {
    list: (signal?: AbortSignal) =>
      this.request<Paginated<RepositorySummary>>("/api/v1/repositories", { signal }),
    get: (id: string, signal?: AbortSignal) =>
      this.request<RepositorySummary>(`/api/v1/repositories/${encodeURIComponent(id)}`, { signal }),
    stats: (id: string, signal?: AbortSignal) =>
      this.request<RepositoryStats>(`/api/v1/repositories/${encodeURIComponent(id)}/stats`, {
        signal,
      }),
    branches: (id: string, signal?: AbortSignal) =>
      this.request<{ default_branch: string; branches: string[] }>(
        `/api/v1/repositories/${encodeURIComponent(id)}/branches`,
        { signal },
      ),
    add: (
      input: { owner: string; repo: string } | { githubRepoId: number },
      signal?: AbortSignal,
    ) =>
      this.request<RepositorySummary>("/api/v1/repositories", {
        method: "POST",
        body:
          "githubRepoId" in input
            ? { github_repo_id: input.githubRepoId }
            : { owner: input.owner, repo: input.repo },
        signal,
      }),
    remove: (id: string, signal?: AbortSignal) =>
      this.request<{ removed: boolean }>(`/api/v1/repositories/${encodeURIComponent(id)}`, {
        method: "DELETE",
        signal,
      }),
    tree: (id: string, signal?: AbortSignal) =>
      this.request<{ root: TreeNode }>(
        `/api/v1/repositories/${encodeURIComponent(id)}/files/tree`,
        {
          signal,
        },
      ),
    file: (id: string, path: string, ref: string | undefined, signal?: AbortSignal) => {
      const params = new URLSearchParams({ path });
      if (ref) params.set("ref", ref);
      return this.request<FileContent>(
        `/api/v1/repositories/${encodeURIComponent(id)}/files/content?${params.toString()}`,
        { signal },
      );
    },
    search: (id: string, q: string, signal?: AbortSignal) =>
      this.request<{ results: SearchHit[] }>(
        `/api/v1/repositories/${encodeURIComponent(id)}/search?q=${encodeURIComponent(q)}`,
        { signal },
      ),
    addDemo: (signal?: AbortSignal) =>
      this.request<RepositorySummary>("/api/v1/repositories/demo", { method: "POST", signal }),
  };

  // -------------------------------------------------------------------------
  // GitHub
  // -------------------------------------------------------------------------
  github = {
    connectUrl: () => this.url("/api/v1/github/connect"),
    list: (page: number, signal?: AbortSignal) =>
      this.request<Paginated<GitHubRepositoryOption> & { connect_url?: string }>(
        `/api/v1/github/repositories?page=${page}`,
        { signal },
      ),
    status: (signal?: AbortSignal) =>
      this.request<GitHubStatus>("/api/v1/github/status", { signal }),
    /** Adds another account; the server forces the account chooser when one is already connected. */
    addAccountUrl: () => this.url("/api/v1/github/connect"),
    activate: (connectionId: string, signal?: AbortSignal) =>
      this.request<GitHubAccountsResponse>("/api/v1/github/accounts", {
        method: "POST",
        body: { connection_id: connectionId, action: "activate" },
        signal,
      }),
    /** Removes an account together with every repository and chat it owns. */
    removeAccount: (connectionId: string, signal?: AbortSignal) =>
      this.request<GitHubAccountRemoval>("/api/v1/github/accounts", {
        method: "POST",
        body: { connection_id: connectionId, action: "remove" },
        signal,
      }),
    disconnect: (signal?: AbortSignal) =>
      this.request<GitHubDisconnectResponse>("/api/v1/github/disconnect", {
        method: "POST",
        signal,
      }),
  };

  // -------------------------------------------------------------------------
  // Indexing
  // -------------------------------------------------------------------------
  indexing = {
    /**
     * Enqueue an indexing job.
     *
     * Incremental by default; `full` discards existing vectors and re-derives
     * everything, which is what an embedding-model change requires.
     */
    sync: (id: string, branch: string | undefined, full = false, signal?: AbortSignal) =>
      this.request<IndexJob>(`/api/v1/repositories/${encodeURIComponent(id)}/sync`, {
        method: "POST",
        body: { branch, full_rebuild: full },
        signal,
      }),
    job: (id: string, jobId: string, signal?: AbortSignal) =>
      this.request<IndexJob>(
        `/api/v1/repositories/${encodeURIComponent(id)}/jobs/${encodeURIComponent(jobId)}`,
        { signal },
      ),
  };

  // -------------------------------------------------------------------------
  // Chats
  // -------------------------------------------------------------------------
  chats = {
    list: (signal?: AbortSignal) =>
      this.request<Paginated<ChatSummary>>("/api/v1/chats", { signal }),
    create: (repositoryId: string | null, branch: string | null, signal?: AbortSignal) =>
      this.request<ChatDetail>("/api/v1/chats", {
        method: "POST",
        body: { repository_id: repositoryId, branch },
        signal,
      }),
    get: (id: string, signal?: AbortSignal) =>
      this.request<ChatDetail>(`/api/v1/chats/${encodeURIComponent(id)}`, { signal }),
    rename: (id: string, title: string, signal?: AbortSignal) =>
      this.request<ChatDetail>(`/api/v1/chats/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { title },
        signal,
      }),
    remove: (id: string, signal?: AbortSignal) =>
      this.request<{ deleted: boolean }>(`/api/v1/chats/${encodeURIComponent(id)}`, {
        method: "DELETE",
        signal,
      }),
  };

  // -------------------------------------------------------------------------
  // Asking
  // -------------------------------------------------------------------------
  ask = {
    /** Stateless one-shot question. Returns the complete verified answer. */
    once: (
      body: { repository_id: string; branch?: string; question: string },
      signal?: AbortSignal,
    ) =>
      this.request<{
        answer: Answer;
        evidence: EvidenceScore | null;
        commit_sha: string | null;
        branch: string;
        model: string;
        provider: string;
        latency_ms: number;
      }>("/api/v1/ask", { method: "POST", body, signal }),

    /**
     * Streamed answer for a chat.
     *
     * Events arrive as `start -> status -> delta* -> final -> done`, or `error`
     * without `done`. Aborting the signal stops the server-side work; the
     * partial answer is recorded as interrupted, never as a finished one.
     */
    stream: (
      body: { chat_id: string; repository_id: string; question: string; path?: string },
      handlers: StreamHandlers,
      signal?: AbortSignal,
    ) =>
      this.stream(
        `/api/v1/chats/${encodeURIComponent(body.chat_id)}/messages/stream`,
        { repository_id: body.repository_id, question: body.question, path: body.path },
        handlers,
        signal,
      ),

    action: (
      body: { repository_id: string; branch?: string; action: AskAction; target?: string },
      signal?: AbortSignal,
    ) =>
      this.request<{
        answer: Answer;
        evidence: EvidenceScore | null;
        action: AskAction;
        label: string;
        commit_sha: string | null;
        model: string;
        latency_ms: number;
      }>("/api/v1/repositories/action", { method: "POST", body, signal }),
  };
}

export interface SearchHit {
  path: string;
  start_line: number;
  end_line: number;
  language: string | null;
  snippet: string;
  symbol_name: string | null;
  score: number;
}

/** Parses one `text/event-stream` frame into a typed event. */
function parseSseFrame(frame: string): AskStreamEvent | undefined {
  const dataLines: string[] = [];
  for (const rawLine of frame.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line.startsWith(":")) continue; // comment / keep-alive
    if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return undefined;
  try {
    return JSON.parse(dataLines.join("\n")) as AskStreamEvent;
  } catch {
    return undefined;
  }
}

/** Shared instance used by the UI. */
export const api = new ApiClient();
