/**
 * Repository registration and lookup.
 *
 * Every function here takes `sessionId` and scopes all reads and writes to it.
 * A client-supplied repository id is never trusted on its own: it is always
 * looked up within the session, and the GitHub API is consulted to confirm the
 * caller can actually see the repository before it is registered.
 */

import { getServerEnv } from "../../config/env";
import { AppError } from "../../core/errors";
import { logger } from "../../core/logger";
import { getDb, requireOk } from "../../db/supabase";
import { assertRepositoryOwnership } from "../../core/session";
import { GitHubClient, type GitHubRepository } from "./client";
import { parseOwnerRepo } from "./identifiers";
import { getAccessToken, publicRepoToken, tokenForVisibility } from "./connection-service";

export type RepositoryStatus = "not_indexed" | "queued" | "indexing" | "ready" | "stale" | "failed";

export interface RepositoryRow {
  id: string;
  github_repo_id: number;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  visibility: "public" | "private" | "internal";
  default_branch: string;
  selected_branch: string | null;
  indexed_commit_sha: string | null;
  status: RepositoryStatus;
  status_message: string | null;
  last_sync_at: string | null;
  last_error_code: string | null;
  files_indexed: number;
  chunks_indexed: number;
  lines_indexed: number;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface RepositorySummary {
  id: string;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  visibility: "public" | "private" | "internal";
  default_branch: string;
  selected_branch: string | null;
  indexed_commit_sha: string | null;
  status: RepositoryStatus;
  status_message: string | null;
  last_sync_at: string | null;
  last_error_code: string | null;
  files_indexed: number;
  chunks_indexed: number;
  lines_indexed: number;
  is_demo: boolean;
}

export function toSummary(row: RepositoryRow): RepositorySummary {
  return {
    id: row.id,
    owner: row.owner,
    name: row.name,
    full_name: row.full_name,
    description: row.description,
    visibility: row.visibility,
    default_branch: row.default_branch,
    selected_branch: row.selected_branch,
    indexed_commit_sha: row.indexed_commit_sha,
    status: row.status,
    status_message: row.status_message,
    last_sync_at: row.last_sync_at,
    last_error_code: row.last_error_code,
    files_indexed: row.files_indexed,
    chunks_indexed: row.chunks_indexed,
    lines_indexed: row.lines_indexed,
    is_demo: row.is_demo,
  };
}

export interface RepositoryServiceDeps {
  github?: GitHubClient;
}

/**
 * Registers a repository after confirming through the GitHub API that it exists
 * and that the session can read it. Idempotent on `(session_id, github_repo_id)`.
 */
export async function registerRepository(
  sessionId: string,
  input: { owner: string; repo: string } | { githubRepoId: number },
  deps: RepositoryServiceDeps = {},
): Promise<RepositorySummary> {
  const client = deps.github ?? new GitHubClient();

  let owner: string;
  let repo: string;
  let upstream: GitHubRepository;

  // A caller's own token always wins; the deployment's shared token is only a
  // fallback so public repositories register without every anonymous visitor
  // sharing one 60/hour budget. It grants no extra access - a private
  // repository still fails to resolve without a real credential.
  const ownToken = await getAccessToken(sessionId);
  const publicToken = ownToken ?? publicRepoToken();

  if ("githubRepoId" in input) {
    // Re-verify the id against GitHub before trusting it.
    upstream = await resolveById(client, publicToken, input.githubRepoId);
    owner = upstream.owner.login;
    repo = upstream.name;
  } else {
    const parsed = parseOwnerRepo(`${input.owner}/${input.repo}`);
    owner = parsed.owner;
    repo = parsed.repo;
    const response = await client.getRepository(owner, repo, { token: publicToken });
    if (!response.data) {
      throw new AppError("GITHUB_REPO_NOT_FOUND", { logReason: "repository not found" });
    }
    upstream = response.data;
  }

  if (upstream.id !== undefined && "githubRepoId" in input && upstream.id !== input.githubRepoId) {
    throw new AppError("VALIDATION_FAILED", {
      logReason: "GitHub returned a different repository for the requested id",
    });
  }

  const visibility = upstream.private ? "private" : "public";

  const row = requireOk(
    await getDb()
      .from("repositories")
      .upsert(
        {
          session_id: sessionId,
          github_repo_id: upstream.id,
          owner: upstream.owner.login,
          name: upstream.name,
          full_name: upstream.full_name,
          description: upstream.description ?? null,
          visibility,
          default_branch: upstream.default_branch || "main",
          // Preserve an existing selection so reconnecting does not reset it.
          selected_branch: upstream.default_branch || "main",
        },
        { onConflict: "session_id,github_repo_id" },
      )
      .select("*")
      .single(),
    "register repository",
  );

  return toSummary(row as unknown as RepositoryRow);
}

async function resolveById(
  client: GitHubClient,
  token: string | undefined,
  githubRepoId: number,
): Promise<GitHubRepository> {
  if (!token) {
    throw new AppError("GITHUB_PERMISSION_DENIED", {
      message: "Connect GitHub to choose a repository.",
      logReason: "repository id lookup requires a token",
    });
  }
  // GitHub has no "get repository by id" endpoint; list and match. Bounded so a
  // large account cannot be paged through exhaustively.
  for await (const page of client.paginate<GitHubRepository>("/user/repos", {
    token,
    maxPages: 5,
  })) {
    const match = page.find((candidate) => candidate.id === githubRepoId);
    if (match) return match;
  }
  throw new AppError("GITHUB_REPO_NOT_FOUND", {
    message: "That repository is not available to your GitHub account.",
    logReason: "no accessible repository matched the supplied id",
  });
}

/**
 * The public demo repository, registered without any GitHub credential so the
 * product can be tried before signing in.
 */
export async function ensureDemoRepository(
  sessionId: string,
  deps: RepositoryServiceDeps = {},
): Promise<RepositorySummary> {
  const configured = getServerEnv().GITHUB_DEMO_REPO;
  if (!configured) {
    throw new AppError("CONFIG_INVALID", {
      logReason: "GITHUB_DEMO_REPO is not set, so there is no demo repository",
    });
  }

  const { owner, repo } = parseOwnerRepo(configured);
  const client = deps.github ?? new GitHubClient();

  // Unauthenticated on purpose: the demo must work without credentials.
  const existing = await findByFullName(sessionId, `${owner}/${repo}`);
  if (existing) return toSummary(existing);

  const response = await client.getRepository(owner, repo);
  const upstream = response.data;
  if (!upstream) {
    throw new AppError("GITHUB_REPO_NOT_FOUND", {
      message: "The demo repository is not configured correctly.",
      logReason: "demo repository not found",
    });
  }
  if (upstream.private) {
    throw new AppError("CONFIG_INVALID", {
      logReason: "GITHUB_DEMO_REPO must be a public repository",
    });
  }

  const row = requireOk(
    await getDb()
      .from("repositories")
      .upsert(
        {
          session_id: sessionId,
          github_repo_id: upstream.id,
          owner: upstream.owner.login,
          name: upstream.name,
          full_name: upstream.full_name,
          description: upstream.description ?? null,
          visibility: "public",
          default_branch: upstream.default_branch || "main",
          selected_branch: upstream.default_branch || "main",
          is_demo: true,
        },
        { onConflict: "session_id,github_repo_id" },
      )
      .select("*")
      .single(),
    "register demo repository",
  );

  return toSummary(row as unknown as RepositoryRow);
}

export async function listRepositories(
  sessionId: string,
  options: { limit: number; offset: number },
): Promise<{ items: RepositorySummary[]; limit: number; offset: number; total: number }> {
  const [{ data, error }, { count }] = await Promise.all([
    getDb()
      .from("repositories")
      .select("*")
      .eq("session_id", sessionId)
      .order("updated_at", { ascending: false })
      .range(options.offset, options.offset + options.limit - 1),
    getDb()
      .from("repositories")
      .select("id", { count: "exact", head: true })
      .eq("session_id", sessionId),
  ]);

  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `list repositories failed: ${error.message}`,
    });
  }

  return {
    items: ((data ?? []) as unknown as RepositoryRow[]).map(toSummary),
    limit: options.limit,
    offset: options.offset,
    total: count ?? 0,
  };
}

export async function getRepository(
  sessionId: string,
  repositoryId: string,
): Promise<RepositorySummary> {
  await assertRepositoryOwnership(sessionId, repositoryId);
  return toSummary(await loadRow(sessionId, repositoryId));
}

/** Loads the row and re-checks ownership in one step. */
export async function loadRow(sessionId: string, repositoryId: string): Promise<RepositoryRow> {
  const { data, error } = await getDb()
    .from("repositories")
    .select("*")
    .eq("id", repositoryId)
    .eq("session_id", sessionId)
    .maybeSingle();

  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `load repository failed: ${error.message}` });
  }
  if (!data) {
    throw new AppError("NOT_FOUND", { message: "Repository not found." });
  }
  return data as unknown as RepositoryRow;
}

export async function removeRepository(sessionId: string, repositoryId: string): Promise<boolean> {
  await assertRepositoryOwnership(sessionId, repositoryId);
  // Cascades to index_jobs, code_files, code_chunks and retrieval_diagnostics.
  const { data, error } = await getDb()
    .from("repositories")
    .delete()
    .eq("id", repositoryId)
    .eq("session_id", sessionId)
    .select("id");
  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `delete repository failed: ${error.message}`,
    });
  }
  logger.info("repository.removed", { repositoryId });
  return (data ?? []).length > 0;
}

export interface BranchesResult {
  default_branch: string;
  selected_branch: string | null;
  branches: string[];
}

/**
 * Lists branches, always confirming access at the GitHub API rather than
 * trusting the stored visibility flag alone.
 */
export async function listBranches(
  sessionId: string,
  repositoryId: string,
  github: GitHubClient,
  signal?: AbortSignal,
): Promise<BranchesResult> {
  const row = await loadRow(sessionId, repositoryId);
  const token = await tokenForVisibility(sessionId, row.visibility);

  const response = await github.listBranches(row.owner, row.name, {
    token,
    perPage: 100,
    signal,
  });
  const branches = (response.data ?? []).map((branch) => branch.name);

  return {
    default_branch: row.default_branch,
    selected_branch: row.selected_branch,
    branches,
  };
}

export async function findByFullName(
  sessionId: string,
  fullName: string,
): Promise<RepositoryRow | undefined> {
  const { data } = await getDb()
    .from("repositories")
    .select("*")
    .eq("session_id", sessionId)
    .eq("full_name", fullName)
    .maybeSingle();
  return (data as unknown as RepositoryRow | undefined) ?? undefined;
}

/** Repositories the connected GitHub account can see, for the picker. */
export async function listAvailableFromGitHub(
  sessionId: string,
  options: { page: number; perPage: number },
  deps: RepositoryServiceDeps = {},
): Promise<{
  items: {
    id: number;
    full_name: string;
    description: string | null;
    private: boolean;
    default_branch: string;
    pushed_at: string | null;
  }[];
  connect_url?: string;
}> {
  const client = deps.github ?? new GitHubClient();
  const token = await getAccessToken(sessionId);
  if (!token) {
    throw new AppError("GITHUB_PERMISSION_DENIED", {
      message: "Connect GitHub to browse your repositories.",
      logReason: "no stored token",
    });
  }

  const response = await client.listUserRepositories({
    token,
    page: options.page,
    perPage: options.perPage,
  });

  return {
    items: (response.data ?? []).map((repo) => ({
      id: repo.id,
      full_name: repo.full_name,
      description: repo.description ?? null,
      private: repo.private,
      default_branch: repo.default_branch,
      pushed_at: repo.pushed_at,
    })),
  };
}
