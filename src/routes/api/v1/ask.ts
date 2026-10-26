/**
 * Stateless ask endpoint.
 *
 * The simple path: a repository and a question in, an answer with verified
 * citations out. No chat is created, nothing is persisted - this is what a
 * demo or an integration uses before the user has a conversation.
 *
 * For a real conversation use the chat routes, which persist messages.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/ask")({
  server: {
    handlers: {
      POST: defineRoute(
        "/api/v1/ask",
        ({ ok, readJson, z }) =>
          async ({ request, session }) => {
            const [{ generateAnswer }, { getServerEnv }] = await Promise.all([
              import("@/server/services/answer/answer-service"),
              import("@/server/config/env"),
            ]);

            const env = getServerEnv();
            const body = await readJson(
              request,
              z.object({
                repository_id: z.string().uuid(),
                branch: z.string().min(1).max(255).optional(),
                question: z.string().min(1).max(env.MAX_QUESTION_CHARS),
                path: z.string().max(1024).optional(),
              }),
            );

            const result = await generateAnswer({
              sessionId: session.id,
              repositoryId: body.repository_id,
              question: body.question,
              branch: body.branch,
              pathPrefix: body.path,
              signal: request.signal,
            });

            return ok({
              answer: result.answer,
              evidence: result.evidence,
              commit_sha: result.commitSha,
              branch: result.branch,
              model: result.model,
              provider: result.provider,
              latency_ms: result.latencyMs,
            });
          },
        // Asking is the most expensive thing this service does: one embedding
        // call plus one completion.
        { requireGitHub: true, rateLimitProfile: "ask", logClientAddress: true },
      ),
    },
  },
});
