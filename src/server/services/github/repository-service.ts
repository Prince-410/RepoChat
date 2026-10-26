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
import {
  getActiveConnectionId,
  requireActiveCredential,
  requireRepositoryToken,
} from "./connection-service";

export type RepositoryStatus = "not_indexed" | "queued" | "indexing" | "ready" | "stale" | "failed";

export interface RepositoryRow {
  id: string;
  session_id: string;
  github_repo_id: number;
  connection_id: string | null;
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

  // GitHub sign-in is mandatory, and only the caller's own credential is used.
  // The repository is bound to the active account, so switching accounts later
  // changes which repositories are visible without changing who may read them.
  const credential = await requireActiveCredential(sessionId);
  const ownToken = credential.token;

  if ("githubRepoId" in input) {
    // Re-verify the id against GitHub before trusting it.
    upstream = await resolveById(client, ownToken, input.githubRepoId);
    owner = upstream.owner.login;
    repo = upstream.name;
  } else {
    const parsed = parseOwnerRepo(`${input.owner}/${input.repo}`);
    owner = parsed.owner;
    repo = parsed.repo;
    const response = await client.getRepository(owner, repo, { token: ownToken });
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
  const metadata = {
    connection_id: credential.connectionId,
    owner: upstream.owner.login,
    name: upstream.name,
    full_name: upstream.full_name,
    description: upstream.description ?? null,
    visibility,
    default_branch: upstream.default_branch || "main",
  };

  // Re-registering must refresh upstream metadata but must not reset a branch
  // the user chose. A blanket upsert would overwrite `selected_branch` with the
  // default on every login/reconnect. An explicit re-add under another account
  // rebinds ownership to that account.
  const existing = await findByGitHubId(sessionId, upstream.id);
  if (existing) {
    const updated = requireOk(
      await getDb()
        .from("repositories")
        .update(metadata)
        .eq("id", existing.id)
        .eq("session_id", sessionId)
        .select("*")
        .single(),
      "refresh repository",
    );
    return toSummary(updated as unknown as RepositoryRow);
  }

  // `ignoreDuplicates` makes a concurrent registration a no-op instead of a
  // unique-constraint error; the row is loaded below.
  const inserted = await getDb()
    .from("repositories")
    .upsert(
      {
        session_id: sessionId,
        github_repo_id: upstream.id,
        ...metadata,
        selected_branch: upstream.default_branch || "main",
      },
      { onConflict: "session_id,github_repo_id", ignoreDuplicates: true },
    )
    .select("*")
    .maybeSingle();

  const row = inserted.data as unknown as RepositoryRow | null;
  if (row) return toSummary(row);

  const raced = await findByGitHubId(sessionId, upstream.id);
  if (raced) return toSummary(raced);

  throw new AppError("INTERNAL_ERROR", {
    logReason: `register repository failed: ${inserted.error?.message ?? "no row returned"}`,
  });
}

async function findByGitHubId(
  sessionId: string,
  githubRepoId: number,
): Promise<RepositoryRow | undefined> {
  const { data } = await getDb()
    .from("repositories")
    .select("*")
    .eq("session_id", sessionId)
    .eq("github_repo_id", githubRepoId)
    .maybeSingle();
  return (data as unknown as RepositoryRow | null) ?? undefined;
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
 * The public demo repository, registered for a signed-in session.
 *
 * The demo repository is public, but it is still a repository, so registering
 * it requires an authenticated GitHub session - the option to try the product
 * exists, but never as an anonymous bypass. The session's own credential is
 * used so the registration also re-proves the user's GitHub access.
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

  const credential = await requireActiveCredential(sessionId);
  const token = credential.token;
  const { owner, repo } = parseOwnerRepo(configured);
  const client = deps.github ?? new GitHubClient();

  const existing = await findByFullName(sessionId, `${owner}/${repo}`);
  if (existing) {
    if (existing.connection_id === credential.connectionId) return toSummary(existing);
    // The demo follows the active account: connected under a new account, the
    // session must actually see it in that account's repository list.
    const rebound = requireOk(
      await getDb()
        .from("repositories")
        .update({ connection_id: credential.connectionId })
        .eq("id", existing.id)
        .eq("session_id", sessionId)
        .select("*")
        .single(),
      "rebind demo repository",
    );
    return toSummary(rebound as unknown as RepositoryRow);
  }

  const response = await client.getRepository(owner, repo, { token });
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
  if (upstream.archived) {
    throw new AppError("CONFIG_INVALID", {
      logReason: "GITHUB_DEMO_REPO must not be an archived repository",
    });
  }

  const row = requireOk(
    await getDb()
      .from("repositories")
      .upsert(
        {
          session_id: sessionId,
          connection_id: credential.connectionId,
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
  const activeId = await getActiveConnectionId(sessionId);
  if (!activeId) {
    return { items: [], limit: options.limit, offset: options.offset, total: 0 };
  }

  // Repositories without an account predate account scoping and remain visible;
  // everything else belongs to exactly one account.
  const visible = `connection_id.eq.${activeId},connection_id.is.null`;
  const [{ data, error }, { count }] = await Promise.all([
    getDb()
      .from("repositories")
      .select("*")
      .eq("session_id", sessionId)
      .or(visible)
      .order("updated_at", { ascending: false })
      .range(options.offset, options.offset + options.limit - 1),
    getDb()
      .from("repositories")
      .select("id", { count: "exact", head: true })
      .eq("session_id", sessionId)
      .or(visible),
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

/**
 * Loads a repository visible under the active account.
 *
 * A repository registered under another account is reported as not found, the
 * same as one that does not exist, so the API cannot be used to enumerate the
 * hidden set.
 */
export async function loadRow(sessionId: string, repositoryId: string): Promise<RepositoryRow> {
  const row = await loadRowAnyAccount(sessionId, repositoryId);
  const activeId = await getActiveConnectionId(sessionId);
  if (row.connection_id && row.connection_id !== activeId) {
    throw new AppError("NOT_FOUND", { message: "Repository not found." });
  }
  return row;
}

/** Worker-side load: indexing follows the repository's own account. */
export async function loadRowAnyAccount(
  sessionId: string,
  repositoryId: string,
): Promise<RepositoryRow> {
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
 * trusting the stored visibility flag alone. Uses the credential of the account
 * that owns the repository.
 */
export async function listBranches(
  sessionId: string,
  repositoryId: string,
  github: GitHubClient,
  signal?: AbortSignal,
): Promise<BranchesResult> {
  const row = await loadRow(sessionId, repositoryId);
  const token = await requireRepositoryToken(row);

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
  const credential = await requireActiveCredential(sessionId);
  const token = credential.token;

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
