/**
 * Account switching and removal.
 *
 * One endpoint for both, because they share authorization and return the same
 * account list the UI renders. `activate` only changes which account the
 * session uses; `remove` deletes the account's repositories and chats, as the
 * account owns them.
 *
 * `requireGitHub` is checked against the state at request start. Removing the
 * last account legitimately leaves the session anonymous, so the response
 * reports `connected: false` rather than throwing.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/github/accounts")({
  server: {
    handlers: {
      POST: defineRoute(
        "/api/v1/github/accounts",
        ({ ok, readJson, z }) =>
          async ({ request, session }) => {
            const [{ activateConnection, listConnections, removeConnection }] = await Promise.all([
              import("@/server/services/github/connection-service"),
            ]);

            const body = await readJson(
              request,
              z.object({
                connection_id: z.string().uuid(),
                action: z.enum(["activate", "remove"]),
              }),
            );

            if (body.action === "activate") {
              await activateConnection(session.id, body.connection_id);
              const accounts = await listConnections(session.id);
              return ok({
                accounts: accounts.map(toAccountSummary),
                active_login: accounts.find((account) => account.isActive)?.login ?? null,
                connected: true,
              });
            }

            const removal = await removeConnection(session.id, body.connection_id);
            const accounts = await listConnections(session.id);
            const active = accounts.find((account) => account.isActive);

            return ok({
              accounts: accounts.map(toAccountSummary),
              active_login: active?.login ?? null,
              connected: Boolean(removal.nextConnectionId),
              removed_repositories: removal.removedRepositories,
              removed_chats: removal.removedChats,
            });
          },
        { requireGitHub: true, rateLimitProfile: "write" },
      ),
    },
  },
});

function toAccountSummary(account: { id: string; login: string; isActive: boolean }) {
  return { id: account.id, login: account.login, active: account.isActive };
}
