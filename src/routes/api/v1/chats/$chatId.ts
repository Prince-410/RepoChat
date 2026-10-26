/**
 * A single chat: metadata, messages, rename and delete.
 *
 * Ownership is re-checked in the service layer for every operation, so a chat
 * id from another session returns 404 rather than 403.
 *
 * A chat created under another account is returned with `account_active:
 * false`, its messages withheld, and the owning login, so a direct link can
 * offer "Switch to @account" instead of pretending the chat vanished.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

interface ChatParams {
  chatId: string;
}

export const Route = createFileRoute("/api/v1/chats/$chatId")({
  server: {
    handlers: {
      GET: defineRoute<ChatParams>(
        "/api/v1/chats/$chatId",
        ({ ok }) =>
          async ({ session, params }) => {
            const [{ getChatAccount, listMessages, loadChat }] = await Promise.all([
              import("@/server/services/chat/chat-service"),
            ]);
            const chat = await loadChat(session.id, params["chatId"]);
            const account = await getChatAccount(session.id, chat);

            return ok({
              ...chat,
              connection_login: account.login,
              account_active: account.isActive,
              messages: account.isActive ? await listMessages(session.id, chat.id) : [],
            });
          },
        { requireGitHub: true, rateLimitProfile: "read" },
      ),

      PATCH: defineRoute<ChatParams>(
        "/api/v1/chats/$chatId",
        ({ ok, readJson, z }) =>
          async ({ request, session, params }) => {
            const [{ renameChat }] = await Promise.all([
              import("@/server/services/chat/chat-service"),
            ]);
            const body = await readJson(request, z.object({ title: z.string().min(1).max(200) }));
            return ok(await renameChat(session.id, params["chatId"], body.title));
          },
        { requireGitHub: true, rateLimitProfile: "write" },
      ),

      DELETE: defineRoute<ChatParams>(
        "/api/v1/chats/$chatId",
        ({ ok }) =>
          async ({ session, params }) => {
            const [{ deleteChat }] = await Promise.all([
              import("@/server/services/chat/chat-service"),
            ]);
            // Messages cascade from the chat row.
            await deleteChat(session.id, params["chatId"]);
            return ok({ deleted: true });
          },
        { requireGitHub: true, rateLimitProfile: "write" },
      ),
    },
  },
});
