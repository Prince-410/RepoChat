/**
 * Codebase actions.
 *
 * Each runs the same retrieval, generation and citation-verification pipeline
 * as a normal question, so an action's citations are as trustworthy as an
 * answer's. An action that the index cannot satisfy returns an honest reason.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/repositories/action")({
  server: {
    handlers: {
      POST: defineRoute(
        "/api/v1/repositories/action",
        ({ ok, readJson, z }) =>
          async ({ request, session }) => {
            const [{ runAction, isKnownAction }, { AppError }] = await Promise.all([
              import("@/server/services/answer/action-service"),
              import("@/server/core/errors"),
            ]);

            const body = await readJson(
              request,
              z.object({
                repository_id: z.string().uuid(),
                action: z.string().min(1).max(64),
                target: z.string().max(1024).optional(),
                branch: z.string().min(1).max(255).optional(),
              }),
            );

            if (!isKnownAction(body.action)) {
              throw new AppError("ACTION_NOT_SUPPORTED", {
                message: `"${body.action}" is not a supported action.`,
                logReason: `unknown action ${body.action}`,
              });
            }

            const result = await runAction({
              sessionId: session.id,
              repositoryId: body.repository_id,
              action: body.action,
              target: body.target,
              branch: body.branch,
              signal: request.signal,
            });

            return ok({
              answer: result.answer,
              evidence: result.evidence,
              action: result.action,
              label: result.label,
              commit_sha: result.commitSha,
              branch: result.branch,
              model: result.model,
              latency_ms: result.latencyMs,
            });
          },
        { requireGitHub: true, rateLimitProfile: "ask", logClientAddress: true },
      ),
    },
  },
});
