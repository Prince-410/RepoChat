/**
 * Starts the OAuth flow.
 *
 * Issues a 302 to GitHub with a random `state`, and sets a short-lived signed
 * HttpOnly cookie holding that state (plus the PKCE verifier when enabled). The
 * callback compares the two; without the cookie the exchange never happens.
 *
 * A GET performs a state-changing side effect (it mints a cookie), so this
 * route is deliberately not a silent fetch target - the UI navigates to it.
 *
 * No static server imports: see the note in `callback.ts`.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/github/connect")({
  server: {
    handlers: {
      GET: defineRoute("/api/v1/github/connect", () => async ({ url, session }) => {
        const [{ isProduction }, { AppError }, { signSessionPayload }, oauth, { listConnections }] =
          await Promise.all([
            import("@/server/config/env"),
            import("@/server/core/errors"),
            import("@/server/core/crypto"),
            import("@/server/services/github/oauth"),
            import("@/server/services/github/connection-service"),
          ]);

        if (!oauth.isOAuthConfigured()) {
          // Not a 500: the UI needs to explain why the button cannot work.
          throw new AppError("GITHUB_AUTH_FAILED", {
            message: "GitHub sign-in is not configured on this server.",
            logReason: "oauth requested but GITHUB_CLIENT_ID is not set",
          });
        }

        const returnTo = url.searchParams.get("returnTo");
        const existing = await listConnections(session.id);
        const {
          url: authorizeUrl,
          cookieValue,
          state,
          expiresAt,
        } = await oauth.buildAuthorizeRedirect(url, signSessionPayload, returnTo, {
          // "Add another account" must not silently reuse the current one.
          forceAccountChoice: existing.length > 0,
        });
        const { recordOAuthState } = await import("@/server/services/github/oauth-state-service");
        await recordOAuthState(session.id, state, expiresAt);

        const cookieParts = [
          `${oauth.OAUTH_STATE_COOKIE}=${encodeURIComponent(cookieValue)}`,
          "Path=/",
          "HttpOnly",
          "SameSite=Lax",
          `Max-Age=${oauth.STATE_TTL_SECONDS}`,
          ...(isProduction() ? ["Secure"] : []),
        ];

        return new Response(null, {
          status: 302,
          headers: {
            location: authorizeUrl,
            "set-cookie": cookieParts.join("; "),
            "cache-control": "no-store",
          },
        });
      }),
    },
  },
});
