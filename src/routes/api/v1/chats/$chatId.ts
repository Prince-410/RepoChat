/**
 * A single chat: metadata, messages, rename and delete.
 *
 * Ownership is re-checked in the service layer for every operation, so a chat
 * id from another session returns 404 rather than 403.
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
            const [{ loadChat, listMessages }] = await Promise.all([
              import("@/server/services/chat/chat-service"),
            ]);
            const chat = await loadChat(session.id, params["chatId"]);
            return ok({ ...chat, messages: await listMessages(session.id, chat.id) });
          },
        { rateLimitProfile: "read" },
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
        { rateLimitProfile: "write" },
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
        { rateLimitProfile: "write" },
      ),
    },
  },
});
