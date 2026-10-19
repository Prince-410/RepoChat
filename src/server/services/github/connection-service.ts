/**
 * Storage and retrieval of GitHub credentials.
 *
 * Access tokens are encrypted with AES-256-GCM before they reach Postgres and
 * are never returned by any API response. A session with no connection falls
 * back to unauthenticated access, which is sufficient for public repositories
 * and is what lets the demo work without signing in.
 */

import { getServerEnv } from "../../config/env";
import { decryptSecret, encryptSecret } from "../../core/crypto";
import { AppError } from "../../core/errors";
import { getDb, requireOk } from "../../db/supabase";
import { linkGitHubIdentity } from "../../core/session";

export interface GitHubConnection {
  id: string;
  login: string;
  scopes: string[];
  /** True when a token is present and decryptable. */
  hasToken: boolean;
}

interface ConnectionRow {
  id: string;
  github_login: string;
  scopes: string[];
  token_ciphertext: string | null;
  token_iv: string | null;
}

export async function getConnection(sessionId: string): Promise<GitHubConnection | undefined> {
  const { data } = await getDb()
    .from("github_connections")
    .select("id, github_login, scopes, token_ciphertext, token_iv")
    .eq("session_id", sessionId)
    .maybeSingle();

  const row = data as unknown as ConnectionRow | null;
  if (!row) return undefined;

  return {
    id: row.id,
    login: row.github_login,
    scopes: row.scopes ?? [],
    hasToken: Boolean(row.token_ciphertext && row.token_iv),
  };
}

/**
 * Upserts the connection for a session and upgrades the anonymous session to a
 * GitHub-identified one. Idempotent: reconnecting just replaces the token.
 */
export async function upsertConnection(
  sessionId: string,
  identity: { id: number; login: string },
  accessToken: string,
  scopes: string[],
): Promise<GitHubConnection> {
  const encrypted = await encryptSecret(accessToken);

  const row = requireOk(
    await getDb()
      .from("github_connections")
      .upsert(
        {
          session_id: sessionId,
          github_user_id: identity.id,
          github_login: identity.login,
          token_ciphertext: encrypted.ciphertext,
          token_iv: encrypted.iv,
          scopes,
        },
        { onConflict: "session_id,github_user_id" },
      )
      .select("id, github_login, scopes")
      .single(),
    "upsert github connection",
  );

  await linkGitHubIdentity(sessionId, identity.id, identity.login);

  const result = row as unknown as ConnectionRow;
  return { id: result.id, login: result.github_login, scopes: result.scopes ?? [], hasToken: true };
}

/**
 * Returns the decrypted access token, or `undefined` for an unauthenticated
 * session. Public repositories work without it.
 */
export async function getAccessToken(sessionId: string): Promise<string | undefined> {
  const { data } = await getDb()
    .from("github_connections")
    .select("token_ciphertext, token_iv")
    .eq("session_id", sessionId)
    .maybeSingle();

  const row = data as { token_ciphertext: string | null; token_iv: string | null } | null;
  if (!row?.token_ciphertext || !row.token_iv) return undefined;

  return decryptSecret({ ciphertext: row.token_ciphertext, iv: row.token_iv });
}

/**
 * The token to use when reading a repository.
 *
 * A private repository requires a token; a public one does not, so a session
 * that never connected GitHub still gets full functionality on public code.
 *
 * For public repositories with no token of the caller's own, a server-side
 * `GITHUB_TOKEN` may stand in. That raises the anonymous 60/hour ceiling to
 * 5000/hour, which is what makes indexing a real repository practical on a
 * shared deployment. It is scoped three ways: the caller's own token always
 * wins, it is never offered for private or internal repositories, and it is
 * only ever attached to api.github.com requests.
 */
export async function tokenForVisibility(
  sessionId: string,
  visibility: "public" | "private" | "internal",
): Promise<string | undefined> {
  const token = await getAccessToken(sessionId);
  if (token) return token;
  if (visibility === "public") return publicRepoToken();
  throw new AppError("GITHUB_PERMISSION_DENIED", {
    message: "Connect GitHub to use private repositories.",
    logReason: `no token for ${visibility} repository`,
  });
}

/**
 * The shared server-side token, or `undefined` when none is configured.
 *
 * Read through `publicRepoToken()` rather than straight from the environment
 * so that every use of a shared credential passes this one point. Configuration
 * is read on each call rather than cached at module scope, matching the rest of
 * the codebase and keeping a misconfigured deployment from throwing on import.
 */
export function publicRepoToken(): string | undefined {
  try {
    return getServerEnv().GITHUB_TOKEN;
  } catch {
    return undefined;
  }
}

export async function disconnect(sessionId: string): Promise<boolean> {
  const { data, error } = await getDb()
    .from("github_connections")
    .delete()
    .eq("session_id", sessionId)
    .select("id");
  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `disconnect failed: ${error.message}`,
    });
  }
  return (data ?? []).length > 0;
}

export function encryptionConfigured(): boolean {
  return Boolean(getServerEnv().TOKEN_ENCRYPTION_KEY);
}
