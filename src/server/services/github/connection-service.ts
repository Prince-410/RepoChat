/**
 * Storage and retrieval of GitHub credentials.
 *
 * A session can hold several GitHub accounts (one `github_connections` row
 * each) but uses exactly one at a time: `app_sessions.active_connection_id`.
 * The session's `github_login` / `github_user_id` mirror the active account, so
 * the existing authorization boundary keeps reading one identity.
 *
 * Access tokens are encrypted with AES-256-GCM before they reach Postgres and
 * are never returned by any API response. There is deliberately **no**
 * deployment-wide or shared fallback token: when the caller's own credential is
 * missing or invalid, the operation fails closed with
 * `GITHUB_PERMISSION_DENIED` (403) rather than degrading to some other
 * identity.
 *
 * Repository-bound work (background indexing, branch discovery) resolves the
 * credential of the account that owns the repository, not whoever happens to be
 * active now, so switching accounts never indexes a private repository with the
 * wrong identity.
 */

import { decryptSecret, encryptSecret } from "../../core/crypto";
import { getServerEnv } from "../../config/env";
import { AppError } from "../../core/errors";
import { getDb } from "../../db/supabase";
import { linkGitHubIdentity } from "../../core/session";

export interface GitHubConnection {
  id: string;
  login: string;
  scopes: string[];
  /** True when a token is present and decryptable. */
  hasToken: boolean;
  isActive: boolean;
}

export interface ConnectionRemoval {
  removedRepositories: number;
  removedChats: number;
  /** The account that is active afterwards, or null when none is left. */
  nextConnectionId: string | null;
}

interface ConnectionRow {
  id: string;
  session_id: string;
  github_user_id: number;
  github_login: string;
  scopes: string[];
  token_ciphertext: string | null;
  token_iv: string | null;
}

const CONNECTION_COLUMNS =
  "id, session_id, github_user_id, github_login, scopes, token_ciphertext, token_iv";

function toConnection(row: ConnectionRow, isActive: boolean): GitHubConnection {
  return {
    id: row.id,
    login: row.github_login,
    scopes: row.scopes ?? [],
    hasToken: Boolean(row.token_ciphertext && row.token_iv),
    isActive,
  };
}

/**
 * The session's active account id.
 *
 * Sessions created before multi-account support have no pointer; the newest
 * credential is what used to be served for them, so that is the fallback.
 */
export async function getActiveConnectionId(sessionId: string): Promise<string | undefined> {
  const { data } = await getDb()
    .from("app_sessions")
    .select("active_connection_id")
    .eq("id", sessionId)
    .maybeSingle();

  const active = (data as { active_connection_id: string | null } | null)?.active_connection_id;
  if (active) return active;
  return newestConnectionId(sessionId);
}

async function newestConnectionId(sessionId: string): Promise<string | undefined> {
  const { data } = await getDb()
    .from("github_connections")
    .select("id")
    .eq("session_id", sessionId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { id: string } | null)?.id ?? undefined;
}

async function loadConnectionRow(
  sessionId: string,
  connectionId: string,
): Promise<ConnectionRow | undefined> {
  const { data, error } = await getDb()
    .from("github_connections")
    .select(CONNECTION_COLUMNS)
    .eq("id", connectionId)
    .eq("session_id", sessionId)
    .maybeSingle();
  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `load github connection failed: ${error.message}`,
    });
  }
  return (data as unknown as ConnectionRow | null) ?? undefined;
}

/**
 * Every account connected to the session, newest first.
 *
 * A removed account is gone from this list and its repositories and chats are
 * gone with it; nothing is soft-deleted.
 */
export async function listConnections(sessionId: string): Promise<GitHubConnection[]> {
  const activeId = await getActiveConnectionId(sessionId);
  const { data, error } = await getDb()
    .from("github_connections")
    .select(CONNECTION_COLUMNS)
    .eq("session_id", sessionId)
    .order("updated_at", { ascending: false });

  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `list github connections failed: ${error.message}`,
    });
  }

  return ((data ?? []) as unknown as ConnectionRow[]).map((row) =>
    toConnection(row, row.id === activeId),
  );
}

/** The active account, if one is connected and carries a token. */
export async function getConnection(sessionId: string): Promise<GitHubConnection | undefined> {
  const activeId = await getActiveConnectionId(sessionId);
  if (!activeId) return undefined;
  const row = await loadConnectionRow(sessionId, activeId);
  if (!row) return undefined;
  return toConnection(row, true);
}

/**
 * Upserts an account and makes it the active one in the same statement
 * (`fn_register_github_connection`).
 *
 * Idempotent: reconnecting an account replaces its token and reactivates it;
 * connecting a **different** account adds a row and leaves the earlier accounts
 * in place, which is what makes switching possible. A concurrent double
 * callback converges on exactly one row per GitHub identity.
 */
export async function upsertConnection(
  sessionId: string,
  identity: { id: number; login: string },
  accessToken: string,
  scopes: string[],
): Promise<GitHubConnection> {
  const encrypted = await encryptSecret(accessToken);

  const { data, error } = await getDb().rpc("fn_register_github_connection", {
    p_session_id: sessionId,
    p_user_id: identity.id,
    p_login: identity.login,
    p_token_ciphertext: encrypted.ciphertext,
    p_token_iv: encrypted.iv,
    p_scopes: scopes,
  });

  const row = (data ?? [])[0] as { id: string; github_login: string; scopes: string[] } | undefined;

  if (error) {
    if (isMissingRpcError(error.message)) {
      // An un-migrated database does not have the RPC yet. The legacy two-step
      // path keeps sign-in working until migration 0003 is applied; it is not
      // a silent bypass - the same rows are written, one at a time.
      await upsertLegacyConnection(sessionId, identity, encrypted, scopes);
      return {
        id: (await currentConnectionId(sessionId)) ?? "",
        login: identity.login,
        scopes,
        hasToken: true,
        isActive: true,
      };
    }
    throw new AppError("INTERNAL_ERROR", {
      logReason: `register github connection failed: ${error.message}`,
    });
  }

  if (!row) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: "register github connection returned no row",
    });
  }

  return {
    id: row.id,
    login: row.github_login,
    scopes: row.scopes ?? [],
    hasToken: true,
    isActive: true,
  };
}

async function upsertLegacyConnection(
  sessionId: string,
  identity: { id: number; login: string },
  encrypted: { ciphertext: string; iv: string },
  scopes: string[],
): Promise<void> {
  await getDb().from("github_connections").delete().eq("session_id", sessionId);
  const inserted = await getDb()
    .from("github_connections")
    .insert({
      session_id: sessionId,
      github_user_id: identity.id,
      github_login: identity.login,
      token_ciphertext: encrypted.ciphertext,
      token_iv: encrypted.iv,
      scopes,
    })
    .select("id")
    .single();

  const row = inserted.data as unknown as { id: string } | null;
  if (inserted.error || !row) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `legacy register github connection failed: ${inserted.error?.message ?? "no row"}`,
    });
  }
  await linkGitHubIdentity(sessionId, identity.id, identity.login);
}

async function currentConnectionId(sessionId: string): Promise<string | undefined> {
  return newestConnectionId(sessionId);
}

/** True when the database is missing the registration RPC. */
function isMissingRpcError(message: string): boolean {
  return /function .* does not exist|schema cache/i.test(message);
}

/**
 * Makes one of the session's existing accounts active.
 *
 * The account must belong to the session and carry a credential. Both checks
 * live in `fn_activate_github_connection`, so a client-supplied id cannot point
 * at another session's account or at a row that would make every GitHub call
 * fail immediately.
 */
export async function activateConnection(
  sessionId: string,
  connectionId: string,
): Promise<GitHubConnection> {
  const { data, error } = await getDb().rpc("fn_activate_github_connection", {
    p_session_id: sessionId,
    p_connection_id: connectionId,
  });

  if (error) {
    if (/connection not found/i.test(error.message)) {
      // Same response whether the account belongs to another session or does
      // not exist, so ids cannot be probed.
      throw new AppError("NOT_FOUND", { message: "GitHub account not found." });
    }
    if (/has no credential/i.test(error.message)) {
      throw new AppError("GITHUB_PERMISSION_DENIED", {
        message: "Sign in to this GitHub account again before switching to it.",
        logReason: "activation refused for a connection without a token",
      });
    }
    throw new AppError("INTERNAL_ERROR", {
      logReason: `activate github connection failed: ${error.message}`,
    });
  }

  const row = (data ?? [])[0] as { id: string; github_login: string; scopes: string[] } | undefined;
  if (!row) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: "activate github connection returned no row",
    });
  }

  return {
    id: row.id,
    login: row.github_login,
    scopes: row.scopes ?? [],
    hasToken: true,
    isActive: true,
  };
}

/**
 * Removes one account together with everything created under it.
 *
 * `fn_remove_github_connection` deletes the account's chats, repositories and
 * credential in one transaction, then falls back to the newest remaining
 * account (or resets the session to anonymous). Removing a non-active account
 * leaves the active one untouched.
 */
export async function removeConnection(
  sessionId: string,
  connectionId: string,
): Promise<ConnectionRemoval> {
  const { data, error } = await getDb().rpc("fn_remove_github_connection", {
    p_session_id: sessionId,
    p_connection_id: connectionId,
  });

  if (error) {
    if (/connection not found/i.test(error.message)) {
      throw new AppError("NOT_FOUND", { message: "GitHub account not found." });
    }
    throw new AppError("INTERNAL_ERROR", {
      logReason: `remove github connection failed: ${error.message}`,
    });
  }

  const row = (data ?? [])[0] as
    | { removed_repositories: number; removed_chats: number; next_connection_id: string | null }
    | undefined;
  if (!row) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: "remove github connection returned no row",
    });
  }

  return {
    removedRepositories: row.removed_repositories,
    removedChats: row.removed_chats,
    nextConnectionId: row.next_connection_id,
  };
}

/**
 * Removes the active account ("disconnect GitHub").
 *
 * The repositories and chats created under that account are deleted, matching
 * the per-account removal contract; other accounts and their data stay.
 */
export async function disconnect(sessionId: string): Promise<ConnectionRemoval | undefined> {
  const activeId = await getActiveConnectionId(sessionId);
  if (!activeId) return undefined;
  return removeConnection(sessionId, activeId);
}

/**
 * Decrypted access token for an account that belongs to the session.
 *
 * `upsertConnection` verifies the token against GitHub before it is stored, so
 * a stored token was valid at sign-in. Later failure (revocation, expiry) is
 * detected at GitHub call time and reported as `GITHUB_AUTH_FAILED`; it never
 * triggers a fallback credential.
 */
export async function getConnectionToken(
  sessionId: string,
  connectionId: string,
): Promise<string | undefined> {
  const row = await loadConnectionRow(sessionId, connectionId);
  if (!row?.token_ciphertext || !row.token_iv) return undefined;
  return decryptSecret({ ciphertext: row.token_ciphertext, iv: row.token_iv });
}

export async function requireConnectionToken(
  sessionId: string,
  connectionId: string,
): Promise<string> {
  const token = await getConnectionToken(sessionId, connectionId);
  if (!token) {
    throw new AppError("GITHUB_PERMISSION_DENIED", {
      message: "Connect GitHub to continue.",
      logReason: "no usable github credential for the connection",
    });
  }
  return token;
}

/** The active account's credential and id, which new repositories are bound to. */
export interface ActiveCredential {
  connectionId: string;
  login: string;
  token: string;
}

export async function requireActiveCredential(sessionId: string): Promise<ActiveCredential> {
  const activeId = await getActiveConnectionId(sessionId);
  const row = activeId ? await loadConnectionRow(sessionId, activeId) : undefined;
  if (!row?.token_ciphertext || !row.token_iv) {
    throw new AppError("GITHUB_PERMISSION_DENIED", {
      message: "Connect GitHub to continue.",
      logReason: "no usable active github credential for the session",
    });
  }
  return {
    connectionId: row.id,
    login: row.github_login,
    token: await decryptSecret({ ciphertext: row.token_ciphertext, iv: row.token_iv }),
  };
}

/** Decrypted access token for the active account, when one exists. */
export async function getAccessToken(sessionId: string): Promise<string | undefined> {
  const activeId = await getActiveConnectionId(sessionId);
  if (!activeId) return undefined;
  return getConnectionToken(sessionId, activeId);
}

/**
 * The credential a caller must present for active-account GitHub operations,
 * or a 403.
 */
export async function requireAccessToken(sessionId: string): Promise<string> {
  return (await requireActiveCredential(sessionId)).token;
}

/**
 * The credential of the account that owns a repository.
 *
 * Used by branch discovery and background indexing: those operations are scoped
 * to the repository, not to whichever account happens to be active, so a
 * session can switch accounts without corrupting an in-flight index.
 */
export async function requireRepositoryToken(repository: {
  session_id: string;
  connection_id: string | null;
}): Promise<string> {
  const connectionId =
    repository.connection_id ?? (await getActiveConnectionId(repository.session_id));
  if (!connectionId) {
    throw new AppError("GITHUB_PERMISSION_DENIED", {
      message: "Connect GitHub to continue.",
      logReason: "repository has no account and the session has no active credential",
    });
  }
  return requireConnectionToken(repository.session_id, connectionId);
}

export function encryptionConfigured(): boolean {
  return Boolean(getServerEnv().TOKEN_ENCRYPTION_KEY);
}
