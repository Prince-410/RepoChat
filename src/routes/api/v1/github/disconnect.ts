/**
 * Disconnects the active GitHub account.
 *
 * An account owns the repositories and chats created under it, so removing it
 * removes those too (in one transaction, via `fn_remove_github_connection`). If
 * another account is connected, it becomes active; otherwise the session
 * becomes anonymous.
 *
 * Use `/api/v1/github/accounts` to remove a specific non-active account.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/github/disconnect")({
  server: {
    handlers: {
      POST: defineRoute(
        "/api/v1/github/disconnect",
        ({ ok }) =>
          async ({ session }) => {
            const [{ disconnect, listConnections }] = await Promise.all([
              import("@/server/services/github/connection-service"),
            ]);

            const removal = await disconnect(session.id);
            const accounts = await listConnections(session.id);
            const active = accounts.find((account) => account.isActive);

            return ok({
              disconnected: Boolean(removal),
              connected: Boolean(removal?.nextConnectionId),
              login: active?.login ?? null,
              accounts: accounts.map((account) => ({
                id: account.id,
                login: account.login,
                active: account.isActive,
              })),
              removed_repositories: removal?.removedRepositories ?? 0,
              removed_chats: removal?.removedChats ?? 0,
            });
          },
        { requireGitHub: true, rateLimitProfile: "write" },
      ),
    },
  },
});
