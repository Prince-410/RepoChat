/**
 * Sign out.
 *
 * Revokes the session server-side (a `revoked_at` timestamp, not deletion -
 * the user's repositories, chats and answers survive) and clears the cookie.
 * A caller who presents the revoked cookie again receives a fresh anonymous
 * session in the same response, so the browser ends up in a consistent state
 * instead of half-signed-out.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";
import { CSRF_HEADER } from "@/server/core/http";

export const Route = createFileRoute("/api/v1/auth/logout")({
  server: {
    handlers: {
      POST: defineRoute(
        "/api/v1/auth/logout",
        ({ ok }) =>
          async ({ session, cookies }) => {
            const [{ revokeSession, clearedSessionCookie }] = await Promise.all([
              import("@/server/core/session"),
            ]);
            await revokeSession(session.id);
            cookies.push(clearedSessionCookie());
            return ok({ logged_out: true });
          },
        { rateLimitProfile: "write" },
      ),
    },
  },
});
