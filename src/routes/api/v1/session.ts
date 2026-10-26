/**
 * Returns the current session.
 *
 * Exists for one reason: to let the browser obtain a session cookie **before**
 * it issues any request that creates data.
 *
 * The problem it prevents is subtle and was a real bug. A first-time visitor
 * sends several API calls at once, before the browser holds a session cookie.
 * `ensureSession` cannot merge those - it mints a session per request, so each
 * response carries a different `Set-Cookie` and the browser keeps only the last
 * one. Everything created by the losing requests belongs to a session nobody
 * holds any more: adding the demo repository appeared to succeed, then every
 * read of it returned 404, and the page looked broken in a way that was very
 * hard to trace back to the cookie.
 *
 * The client calls this once, single-flighted, before fanning out. It is cheap
 * and it returns nothing that is not already the caller's own data.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/session")({
  server: {
    handlers: {
      GET: defineRoute(
        "/api/v1/session",
        ({ ok }) =>
          async ({ session }) => {
            const [{ isGitHubAuthenticated }] = await Promise.all([
              import("@/server/core/session"),
            ]);
            return ok({
              id: session.id,
              is_anonymous: session.isAnonymous,
              authenticated: isGitHubAuthenticated(session),
              github_login: session.githubLogin,
            });
          },
        // A bootstrap must not itself be rate limited into failing, or the
        // page cannot recover. It creates no data.
        { rateLimitPerMinute: 120 },
      ),
    },
  },
});
