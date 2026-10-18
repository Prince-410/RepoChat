/**
 * Whether the signed-in session has a GitHub connection, and where to start
 * one. Works without GitHub configured: it simply reports `false`, which is how
 * the UI shows the "Connect GitHub" button instead of pretending it succeeded.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/github/status")({
  server: {
    handlers: {
      GET: defineRoute("/api/v1/github/status", ({ ok }) => async ({ session, url }) => {
        const [{ getConnection }, { isOAuthConfigured }] = await Promise.all([
          import("@/server/services/github/connection-service"),
          import("@/server/services/github/oauth"),
        ]);

        const configured = isOAuthConfigured();
        if (!configured) {
          return ok({
            connected: false,
            login: null,
            oauth_configured: false,
            connect_url: null,
          });
        }

        const connection = await getConnection(session.id);

        return ok({
          connected: Boolean(connection?.hasToken),
          login: connection?.login ?? null,
          oauth_configured: true,
          connect_url: `${url.origin}/api/v1/github/connect`,
        });
      }),
    },
  },
});
