/**
 * Incremental sync.
 *
 * Differs from a full index in one way: files whose content hash has not changed
 * keep their existing chunks and vectors, so a one-line change costs one blob
 * fetch and one embedding batch instead of re-indexing the repository.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/sync")({
  server: {
    handlers: {
      POST: defineRoute<{ repositoryId: string }>(
        "/api/v1/repositories/$repositoryId/sync",
        ({ ok, readJson, z }) =>
          async ({ request, session, params }) => {
            const [{ enqueueIndexJob, toJobResponse }, { ensureRunnerStarted }] = await Promise.all(
              [import("@/server/services/indexing/job-service"), import("@/server/workers/runner")],
            );

            const body = await readJson(
              request,
              z.object({ branch: z.string().min(1).max(255).optional() }),
            ).catch(() => ({}) as { branch?: string });

            const job = await enqueueIndexJob({
              sessionId: session.id,
              repositoryId: params["repositoryId"],
              branch: body.branch,
              fullRebuild: false,
            });

            ensureRunnerStarted();
            return ok(toJobResponse(job), 202);
          },
        { rateLimitPerMinute: 10 },
      ),
    },
  },
});
