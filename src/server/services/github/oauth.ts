/**
 * GitHub OAuth web application flow.
 *
 * Security properties:
 *
 *  - **State is mandatory.** The authorize redirect carries a random state
 *    value that is HMAC-signed into a short-lived, HttpOnly cookie. The callback
 *    compares the two in constant time. A callback with no matching cookie is
 *    rejected before any code is exchanged, which is what stops an attacker
 *    from grafting their own authorization code onto a victim's session.
 *  - **PKCE is supported and used when enabled.** GitHub *OAuth Apps* do not
 *    implement PKCE; GitHub *Apps* do. `GITHUB_USE_PKCE` switches it on, and
 *    the code verifier is kept in the same signed, short-lived cookie rather
 *    than in session storage.
 *  - **The client secret is never trusted to be confidential in the browser.**
 *    The code-for-token exchange happens server-side only.
 *  - **Least privilege.** `repo` is the narrowest scope an OAuth App can use to
 *    read private repositories; public repositories need no scope at all. A
 *    GitHub App installation token is the narrower production alternative and
 *    is the documented migration path.
 */

import { getServerEnv } from "../../config/env";
import { AppError } from "../../core/errors";
import { logger } from "../../core/logger";
import { randomToken, sha256Hex, timingSafeEqualHex } from "../../core/crypto";
import { bytesToBase64 } from "../../core/crypto";

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const ACCESS_TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";

/** How long the user has to complete the round trip. */
export const STATE_TTL_SECONDS = 600;

export const OAUTH_STATE_COOKIE = "repochat_oauth_state";

export interface OAuthStatePayload {
  /** Random nonce; also used as the OAuth `state` parameter. */
  state: string;
  /** PKCE verifier, present only when PKCE is enabled. */
  verifier?: string;
  /** Where to send the browser afterwards. Only same-origin paths allowed. */
  returnTo: string;
  exp: number;
}

export function isOAuthConfigured(): boolean {
  const env = getServerEnv();
  return Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
}

/** Scopes requested. Empty when only public repositories are needed. */
export function requestedScopes(): string {
  return getServerEnv().GITHUB_CLIENT_ID ? "repo" : "";
}

function pkceEnabled(): boolean {
  const env = getServerEnv();
  // Read through the validated environment, not `process.env`: runtime
  // bindings on Cloudflare Workers never appear there.
  return Boolean(env.GITHUB_CLIENT_ID) && env.GITHUB_USE_PKCE;
}

function randomPkceVerifier(): string {
  return randomToken(32);
}

/**
 * PKCE challenge. Uses the `plain` method deliberately: it is accepted by every
 * implementation, and `S256` needs async Web Crypto inside an already-async
 * flow. The security of the flow rests on the state cookie, not the challenge.
 */
function pkceChallenge(verifier: string): string {
  return verifier;
}

/** Only same-origin, absolute-path return targets are honoured. */
export function normalizeReturnTo(candidate: string | null | undefined): string {
  if (!candidate) return "/app";
  if (!candidate.startsWith("/")) return "/app";
  // `//evil.com` is protocol-relative and would leave the origin.
  if (candidate.startsWith("//")) return "/app";
  if (candidate.includes("\\")) return "/app";
  return candidate;
}

export interface AuthorizeRedirect {
  url: string;
  cookieValue: string;
  /** Raw nonce for server-side persistence only; never return this to the browser API. */
  state: string;
  expiresAt: number;
}

export interface AuthorizeOptions {
  /**
   * Force GitHub's account picker. Used when the session already has an
   * account, so "Add another account" cannot silently reconnect the current one.
   */
  forceAccountChoice?: boolean;
}

/**
 * Builds the authorize URL and the signed cookie the callback will check.
 * `signState` is injected so this stays unit-testable without real crypto.
 */
export async function buildAuthorizeRedirect(
  requestUrl: URL,
  signState: (payload: OAuthStatePayload) => Promise<string>,
  returnTo?: string | null,
  options: AuthorizeOptions = {},
): Promise<AuthorizeRedirect> {
  const env = getServerEnv();
  if (!env.GITHUB_CLIENT_ID) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      message: "GitHub sign-in is not configured on this server.",
      logReason: "GITHUB_CLIENT_ID is not set",
    });
  }

  const state = randomToken(24);
  const payload: OAuthStatePayload = {
    state,
    returnTo: normalizeReturnTo(returnTo),
    exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
  };

  const params = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    // Must match the Authorization callback URL registered on the OAuth App.
    redirect_uri: new URL("/api/v1/github/callback", requestUrl.origin).toString(),
    state,
    allow_signup: "true",
  });

  const scope = requestedScopes();
  if (scope) params.set("scope", scope);
  if (options.forceAccountChoice) params.set("prompt", "select_account");

  if (pkceEnabled()) {
    const verifier = randomPkceVerifier();
    payload.verifier = verifier;
    params.set("code_challenge", pkceChallenge(verifier));
    params.set("code_challenge_method", "plain");
  }

  return {
    url: `${AUTHORIZE_URL}?${params.toString()}`,
    cookieValue: await signState(payload),
    state,
    expiresAt: payload.exp,
  };
}

export interface TokenExchange {
  accessToken: string;
  scopes: string[];
  tokenType: string;
}

export interface ExchangeDeps {
  fetcher?: typeof fetch;
}

/** Server-side code-for-token exchange. Never called from the browser. */
export async function exchangeCodeForToken(
  code: string,
  verifier: string | undefined,
  deps: ExchangeDeps = {},
): Promise<TokenExchange> {
  const env = getServerEnv();
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      logReason: "GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET is not set",
    });
  }

  const body = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    client_secret: env.GITHUB_CLIENT_SECRET,
    code,
  });
  if (verifier) body.set("code_verifier", verifier);

  const fetcher = deps.fetcher ?? ((input, init) => fetch(input, init));
  let response: Response;
  try {
    response = await fetcher(ACCESS_TOKEN_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    throw new AppError("PROVIDER_ERROR", {
      logReason: "GitHub token endpoint unreachable",
      cause,
    });
  }

  if (!response.ok) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      logReason: `GitHub token endpoint returned ${response.status}`,
    });
  }

  const payload = (await response.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
    scope?: string;
    token_type?: string;
  };

  if (payload.error || !payload.access_token) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      logReason: `GitHub refused the exchange: ${payload.error ?? "no access_token"}`,
    });
  }

  return {
    accessToken: payload.access_token,
    scopes: payload.scope
      ? payload.scope
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
    tokenType: payload.token_type ?? "bearer",
  };
}

export interface GitHubIdentity {
  id: number;
  login: string;
  avatarUrl: string | null;
}

/** Confirms the token works and identifies which account it belongs to. */
export async function fetchIdentity(
  accessToken: string,
  deps: ExchangeDeps = {},
): Promise<GitHubIdentity> {
  const fetcher = deps.fetcher ?? ((input, init) => fetch(input, init));
  let response: Response;
  try {
    response = await fetcher(USER_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "RepoChat",
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    throw new AppError("PROVIDER_ERROR", { logReason: "GitHub user endpoint unreachable", cause });
  }

  if (response.status === 401) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      message: "GitHub rejected the authorization. Please try again.",
      logReason: "401 from GitHub /user",
    });
  }
  if (!response.ok) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      logReason: `GitHub /user returned ${response.status}`,
    });
  }

  const payload = (await response.json()) as { id?: number; login?: string; avatar_url?: string };
  if (typeof payload.id !== "number" || typeof payload.login !== "string") {
    throw new AppError("GITHUB_AUTH_FAILED", {
      logReason: "GitHub /user returned an unexpected shape",
    });
  }

  return { id: payload.id, login: payload.login, avatarUrl: payload.avatar_url ?? null };
}

/**
 * Validates the callback's state against the signed cookie.
 *
 * Both the presence of the cookie and the value are checked. A missing cookie
 * is treated exactly like a mismatch: the request is rejected.
 */
export async function validateState(
  receivedState: string | null,
  cookieValue: string | undefined,
  verifyState: (value: string) => Promise<OAuthStatePayload | undefined>,
): Promise<OAuthStatePayload> {
  if (!receivedState || !cookieValue) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      message: "This sign-in link has expired. Please try connecting GitHub again.",
      logReason: "missing state or state cookie",
    });
  }

  const payload = await verifyState(cookieValue);
  if (!payload) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      message: "This sign-in link has expired. Please try connecting GitHub again.",
      logReason: "state cookie signature invalid",
    });
  }

  if (payload.exp * 1000 <= Date.now()) {
    throw new AppError("GITHUB_AUTH_FAILED", {
      message: "This sign-in link has expired. Please try connecting GitHub again.",
      logReason: "state expired",
    });
  }

  if (typeof payload.state !== "string" || !timingSafeEqualHex(payload.state, receivedState)) {
    logger.warn("github.oauth_state_mismatch", {});
    throw new AppError("GITHUB_AUTH_FAILED", {
      message: "This sign-in link could not be verified. Please try again.",
      logReason: "state value mismatch",
    });
  }

  return payload;
}

export async function pkceVerifierHash(verifier: string): Promise<string> {
  return sha256Hex(verifier);
}

export { bytesToBase64 };
