/**
 * OAuth callback.
 *
 * Order matters: the state is validated against the signed cookie *before* the
 * authorization code is exchanged. Exchanging first would let an attacker bind
 * their own code to a victim's browser.
 *
 * On any failure the user is redirected to the app with a readable reason
 * rather than left staring at a JSON error page, because they arrive here from
 * a third-party redirect.
 *
 * Note: this file deliberately has no static server imports. `defineRoute`
 * loads the HTTP layer dynamically, and a static `import` of anything under
 * `src/server/` would put secret-reading code back into the browser import
 * graph. `src/test/app-routing.test.tsx` fails loudly if that regresses.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      return decodeURIComponent(part.slice(separator + 1).trim());
    }
  }
  return undefined;
}

export const Route = createFileRoute("/api/v1/github/callback")({
  server: {
    handlers: {
      GET: defineRoute("/api/v1/github/callback", () => async ({ request, url, session }) => {
        const [
          { isProduction },
          { AppError, isAppError },
          { verifySessionPayload },
          oauth,
          { upsertConnection },
        ] = await Promise.all([
          import("@/server/config/env"),
          import("@/server/core/errors"),
          import("@/server/core/crypto"),
          import("@/server/services/github/oauth"),
          import("@/server/services/github/connection-service"),
        ]);

        type OAuthStatePayload = import("@/server/services/github/oauth").OAuthStatePayload;

        const clearStateCookie = [
          `${oauth.OAUTH_STATE_COOKIE}=`,
          "Path=/",
          "HttpOnly",
          "SameSite=Lax",
          "Max-Age=0",
          ...(isProduction() ? ["Secure"] : []),
        ].join("; ");

        const redirectTo = (reason: string, message: string) =>
          new Response(null, {
            status: 302,
            headers: {
              location: `/app?github=error&reason=${encodeURIComponent(reason)}&message=${encodeURIComponent(message)}`,
              "set-cookie": clearStateCookie,
              "cache-control": "no-store",
            },
          });

        try {
          const providerError = url.searchParams.get("error");
          if (providerError) {
            throw new AppError("GITHUB_AUTH_FAILED", {
              message:
                providerError === "access_denied"
                  ? "GitHub authorization was cancelled."
                  : "GitHub returned an error.",
              logReason: `provider returned error=${providerError}`,
            });
          }

          // 1. Validate state BEFORE exchanging anything.
          const cookieValue = readCookie(request, oauth.OAUTH_STATE_COOKIE);
          const state = await oauth.validateState(
            url.searchParams.get("state"),
            cookieValue,
            (value) => verifySessionPayload<OAuthStatePayload>(value),
          );

          // A signed cookie proves this browser initiated an OAuth flow; the
          // database ledger proves this particular state has not already been
          // used. Consume it before exchanging the provider code so a replay
          // cannot attach an authorization response twice.
          const { consumeOAuthState } =
            await import("@/server/services/github/oauth-state-service");
          const consumed = await consumeOAuthState(session.id, state.state);
          if (!consumed) {
            throw new AppError("GITHUB_AUTH_FAILED", {
              message: "This sign-in link has expired. Please try connecting GitHub again.",
              logReason: "OAuth state was missing, expired, bound to another session, or replayed",
            });
          }

          const code = url.searchParams.get("code");
          if (!code) {
            throw new AppError("GITHUB_AUTH_FAILED", {
              message: "GitHub did not return an authorization code.",
              logReason: "callback without a code parameter",
            });
          }

          // 2. Exchange server-side only.
          const token = await oauth.exchangeCodeForToken(code, state.verifier);

          // 3. Confirm the token identifies a real account.
          const identity = await oauth.fetchIdentity(token.accessToken);

          // 4. Encrypt before it reaches the database.
          await upsertConnection(session.id, identity, token.accessToken, token.scopes);

          const returnTo = oauth.normalizeReturnTo(state.returnTo);
          const separator = returnTo.includes("?") ? "&" : "?";
          return new Response(null, {
            status: 302,
            headers: {
              location: `${returnTo}${separator}github=connected`,
              "set-cookie": clearStateCookie,
              "cache-control": "no-store",
            },
          });
        } catch (error) {
          const appError = isAppError(error)
            ? error
            : new AppError("GITHUB_AUTH_FAILED", { logReason: "unexpected callback failure" });
          return redirectTo(appError.code, appError.message);
        }
      }),
    },
  },
});
