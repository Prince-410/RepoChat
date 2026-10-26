/**
 * Streamed answer for a chat.
 *
 * Returns `text/event-stream`. Event order is `start -> status -> delta* ->
 * final -> done`, or `error` without `done`.
 *
 * A POST rather than a GET, because it creates a user message. The browser
 * reads the stream with `fetch` and a reader, not `EventSource`, which is
 * GET-only.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

interface ChatParams {
  chatId: string;
}

export const Route = createFileRoute("/api/v1/chats/$chatId/messages/stream")({
  server: {
    handlers: {
      POST: defineRoute<ChatParams>(
        "/api/v1/chats/$chatId/messages/stream",
        ({ ok, readJson, z }) =>
          async ({ request, session, params, requestId }) => {
            const [{ streamAnswer }, { getServerEnv }] = await Promise.all([
              import("@/server/services/answer/streaming-service"),
              import("@/server/config/env"),
            ]);

            const env = getServerEnv();
            const body = await readJson(
              request,
              z.object({
                repository_id: z.string().uuid(),
                question: z.string().min(1).max(env.MAX_QUESTION_CHARS),
                path: z.string().max(1024).optional(),
              }),
            );

            // `streamAnswer` resolves and authorizes the chat, the repository
            // and the chat's branch before it returns a stream. A foreign chat
            // or a mismatched repository therefore throws here, while the
            // response is still a normal error envelope. Once headers are sent
            // the status is fixed at 200, so a failure after this point can
            // only be reported as an SSE `error` event.
            const stream = await streamAnswer(
              {
                sessionId: session.id,
                chatId: params["chatId"],
                repositoryId: body.repository_id,
                question: body.question,
                pathPrefix: body.path,
                signal: request.signal,
              },
              requestId,
            );

            return new Response(stream, {
              headers: {
                "content-type": "text/event-stream; charset=utf-8",
                "cache-control": "no-store, no-transform",
                connection: "keep-alive",
                "x-request-id": requestId,
                // Nginx and some CDNs buffer SSE, which breaks token streaming.
                "x-accel-buffering": "no",
              },
            });
          },
        { requireGitHub: true, rateLimitProfile: "ask", logClientAddress: true },
      ),
    },
  },
});
