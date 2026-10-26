/**
 * Chat collection.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/chats/")({
  server: {
    handlers: {
      GET: defineRoute(
        "/api/v1/chats",
        ({ ok, pagination }) =>
          async ({ session, url }) => {
            const [{ listChats }] = await Promise.all([
              import("@/server/services/chat/chat-service"),
            ]);
            return ok(await listChats(session.id, pagination(url, 25, 100)));
          },
        { requireGitHub: true, rateLimitProfile: "read" },
      ),

      POST: defineRoute(
        "/api/v1/chats",
        ({ ok, readJson, z }) =>
          async ({ request, session }) => {
            const [
              { createChat, getChatAccount, listMessages },
              { loadRow },
              { getActiveConnectionId },
              { AppError },
            ] = await Promise.all([
              import("@/server/services/chat/chat-service"),
              import("@/server/services/github/repository-service"),
              import("@/server/services/github/connection-service"),
              import("@/server/core/errors"),
            ]);

            const body = await readJson(
              request,
              z.object({
                repository_id: z.string().uuid().nullable().optional(),
                branch: z.string().min(1).max(255).nullable().optional(),
              }),
            );

            const connectionId = await getActiveConnectionId(session.id);
            if (!connectionId) {
              throw new AppError("GITHUB_PERMISSION_DENIED", {
                message: "Connect GitHub to continue.",
                logReason: "no active github account for a new chat",
              });
            }

            let repositoryId: string | null = null;
            let branch: string | null = null;
            let commitSha: string | null = null;

            if (body.repository_id) {
              // Ownership and active-account visibility are checked by loadRow;
              // an id from another session or account returns 404 and no chat is
              // created against it.
              const repository = await loadRow(session.id, body.repository_id);
              repositoryId = repository.id;
              branch = body.branch ?? repository.selected_branch ?? repository.default_branch;
              commitSha = repository.indexed_commit_sha;
            }

            const chat = await createChat(session.id, {
              connectionId,
              repositoryId,
              branch,
              indexedCommitSha: commitSha,
            });

            const account = await getChatAccount(session.id, chat);
            return ok(
              {
                ...chat,
                connection_login: account.login,
                account_active: account.isActive,
                messages: await listMessages(session.id, chat.id),
              },
              201,
            );
          },
        { requireGitHub: true, rateLimitProfile: "write" },
      ),
    },
  },
});
