/**
 * Whether the signed-in session has a GitHub connection, which accounts it
 * holds, and where to add another. Works without GitHub configured: it simply
 * reports `false`, which is how the UI shows the "Connect GitHub" button
 * instead of pretending it succeeded.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/github/status")({
  server: {
    handlers: {
      GET: defineRoute("/api/v1/github/status", ({ ok }) => async ({ session, url }) => {
        const [{ listConnections }, { isOAuthConfigured }] = await Promise.all([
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
            accounts: [],
          });
        }

        const connections = await listConnections(session.id);
        const active = connections.find((connection) => connection.isActive);

        return ok({
          connected: Boolean(active?.hasToken),
          login: active?.login ?? null,
          oauth_configured: true,
          connect_url: `${url.origin}/api/v1/github/connect`,
          accounts: connections.map((connection) => ({
            id: connection.id,
            login: connection.login,
            active: connection.isActive,
          })),
        });
      }),
    },
  },
});
