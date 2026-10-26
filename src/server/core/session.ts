/**
 * Session identity.
 *
 * GitHub sign-in is mandatory for every repository feature: an anonymous
 * session exists only until the OAuth callback upgrades it, and a protected
 * endpoint refuses it with 401. The visitor's identifier lives in an
 * HTTP-only, SameSite=Lax, signed cookie - never in local storage, never in a
 * URL.
 *
 * Mutating requests additionally require a custom `x-repochat-request` header
 * (see `assertSameOrigin` in http.ts); a cross-origin form post or image tag
 * cannot set custom headers without a CORS preflight, and the preflight is
 * answered only for the configured origins.
 */

import { getDb, requireOk } from "../db/supabase";
import { randomUuid, signSessionPayload, verifySessionPayload } from "./crypto";
import { getServerEnv, isProduction } from "../config/env";
import { AppError } from "./errors";

export const SESSION_COOKIE = "repochat_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const TOUCH_INTERVAL_MS = 10 * 60 * 1000;

export interface SessionRecord {
  id: string;
  isAnonymous: boolean;
  githubLogin: string | null;
}

export function isGitHubAuthenticated(session: SessionRecord): boolean {
  return !session.isAnonymous && Boolean(session.githubLogin);
}

interface SessionRow {
  id: string;
  is_anonymous: boolean;
  github_login: string | null;
  github_user_id?: number | null;
  revoked_at?: string | null;
  last_seen_at: string;
}

function readCookieHeader(request: Request): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === SESSION_COOKIE) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }
  return undefined;
}

function buildCookie(value: string, maxAgeSeconds: number): string {
  const attributes = [
    `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    // Lax still sends the cookie on top-level navigations, which keeps OAuth
    // round-trips working while blocking cross-site POSTs.
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isProduction()) attributes.push("Secure");
  return attributes.join("; ");
}

export function clearedSessionCookie(): string {
  const attributes = [`${SESSION_COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (isProduction()) attributes.push("Secure");
  return attributes.join("; ");
}

export interface SessionResult {
  session: SessionRecord;
  /** Present only when a new session was created. */
  setCookie: string | undefined;
  /** Append to the response's Set-Cookie header when non-empty. */
  cookies: string[];
}

/**
 * Resolves the caller to a session, creating one on first contact.
 * Also used by the login callback to upgrade an anonymous session to an
 * authenticated one.
 */
export async function ensureSession(request: Request): Promise<SessionResult> {
  const cookie = readCookieHeader(request);
  if (cookie) {
    const payload = await verifySessionPayload<{ sid?: unknown; exp?: unknown }>(cookie).catch(
      () => undefined,
    );
    if (!payload) {
      throw new AppError("UNAUTHORIZED", {
        message: "Session is invalid. Please sign in again.",
        logReason: "session cookie signature or format invalid",
      });
    }

    const sid = payload["sid"];
    const exp = payload["exp"];
    if (typeof sid !== "string" || typeof exp !== "number") {
      throw new AppError("UNAUTHORIZED", {
        message: "Session is invalid. Please sign in again.",
        logReason: "session cookie payload missing sid or exp",
      });
    }

    if (exp * 1000 <= Date.now()) {
      throw new AppError("UNAUTHORIZED", {
        message: "Session has expired. Please sign in again.",
        logReason: "session cookie expired",
      });
    }

    const existing = await loadSession(sid);
    if (!existing) {
      throw new AppError("UNAUTHORIZED", {
        message: "Session not found. Please sign in again.",
        logReason: "session id not found in database",
      });
    }

    if (existing.revoked_at) {
      throw new AppError("UNAUTHORIZED", {
        message: "Session has been revoked. Please sign in again.",
        logReason: "session revoked",
      });
    }

    return { session: toRecord(existing), setCookie: undefined, cookies: [] };
  }

  const session = await createSession();
  const value = await signSessionPayload({
    sid: session.id,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  });
  const setCookie = buildCookie(value, SESSION_TTL_SECONDS);
  return { session, setCookie, cookies: [setCookie] };
}

/**
 * Same as `ensureSession` but used when the caller already knows the id, e.g.
 * immediately after the OAuth callback.
 */
export async function issueSessionCookie(sessionId: string): Promise<string> {
  return buildCookie(
    await signSessionPayload({
      sid: sessionId,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    }),
    SESSION_TTL_SECONDS,
  );
}

export async function createSession(isAnonymous = true): Promise<SessionRecord> {
  const row = requireOk(
    await getDb()
      .from("app_sessions")
      .insert({ is_anonymous: isAnonymous })
      .select("id, is_anonymous, github_login")
      .single(),
    "create session",
  );
  return toRecord(row as unknown as SessionRow);
}

async function loadSession(sessionId: string): Promise<SessionRow | undefined> {
  const { data, error } = await getDb()
    .from("app_sessions")
    .select("id, is_anonymous, github_login, github_user_id, revoked_at, last_seen_at")
    .eq("id", sessionId)
    .maybeSingle();
  if (error) return undefined;
  const row = data as unknown as SessionRow | null;
  if (!row) return undefined;
  maybeTouch(row);
  return row;
}

function maybeTouch(row: SessionRow): void {
  const lastSeen = Date.parse(row.last_seen_at);
  if (Number.isFinite(lastSeen) && Date.now() - lastSeen < TOUCH_INTERVAL_MS) return;
  // Best effort: a stale `last_seen_at` only affects retention, never authz.
  void getDb()
    .from("app_sessions")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", row.id)
    .then(
      () => undefined,
      () => undefined,
    );
}

function toRecord(row: SessionRow): SessionRecord {
  return { id: row.id, isAnonymous: row.is_anonymous, githubLogin: row.github_login };
}

export async function linkGitHubIdentity(
  sessionId: string,
  githubUserId: number,
  githubLogin: string,
): Promise<void> {
  requireOk(
    await getDb()
      .from("app_sessions")
      .update({ is_anonymous: false, github_login: githubLogin, github_user_id: githubUserId })
      .eq("id", sessionId)
      .select("id")
      .single(),
    "link github identity",
  );
}

/**
 * Marks a session unusable ("log out").
 *
 * The row is kept, not deleted: every other table holds a foreign key to it,
 * so deleting it would cascade-destroy the user's repositories, chats and
 * messages. Revocation is additive (`revoked_at`) and `loadSession` refuses a
 * revoked row, so the cookie a client still holds becomes inert.
 */
export async function revokeSession(sessionId: string): Promise<void> {
  const { error } = await getDb()
    .from("app_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", sessionId);
  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `revoke session failed: ${error.message}` });
  }
}

/**
 * The GitHub authentication boundary.
 *
 * Called by the request pipeline for every protected route. Anonymous sessions
 * - including sessions created before any OAuth round trip, and sessions whose
 * cookie could not be verified - are 401. State that means "session exists but
 * carries no GitHub identity" and "no session exists at all" are deliberately
 * the same response: a 401 tells the caller to sign in, and distinguishing the
 * two would tell an attacker whether a session they had somehow stolen was
 * recently upgraded.
 */
export function requireGitHubSession(session: SessionRecord): void {
  if (!isGitHubAuthenticated(session)) {
    throw new AppError("UNAUTHORIZED", {
      message: "Sign in with GitHub to use this feature.",
      logReason: "session is not GitHub-authenticated",
    });
  }
}

/**
 * Asserts that a repository row belongs to the session. Called on every
 * sensitive operation - never trusts a client-supplied id on its own.
 */
export async function assertRepositoryOwnership(
  sessionId: string,
  repositoryId: string,
): Promise<void> {
  const { data, error } = await getDb()
    .from("repositories")
    .select("id")
    .eq("id", repositoryId)
    .eq("session_id", sessionId)
    .maybeSingle();
  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `repository lookup failed: ${error.message}`,
    });
  }
  if (!data) {
    // Same response whether the repository does not exist or belongs to someone
    // else, so the API cannot be used to probe for valid ids.
    throw new AppError("NOT_FOUND", { message: "Repository not found." });
  }
}
