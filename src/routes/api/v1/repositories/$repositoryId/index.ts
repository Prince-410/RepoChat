/**
 * Indexing: enqueue, follow progress, and read the resulting tree/files/search.
 *
 * Every handler returns quickly. A repository of any size is processed by the
 * background worker, never inside these requests.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/")({
  server: {
    handlers: {
      /** Full index. */
      POST: defineRoute<{ repositoryId: string }>(
        "/api/v1/repositories/$repositoryId/index",
        ({ ok, readJson, z }) =>
          async ({ request, session, params }) => {
            const [{ enqueueIndexJob, toJobResponse }, { ensureRunnerStarted }] = await Promise.all(
              [import("@/server/services/indexing/job-service"), import("@/server/workers/runner")],
            );

            const body = await readJson(
              request,
              z.object({
                branch: z.string().min(1).max(255).optional(),
                full_rebuild: z.boolean().optional(),
              }),
            ).catch(() => ({}) as { branch?: string; full_rebuild?: boolean });

            const job = await enqueueIndexJob({
              sessionId: session.id,
              repositoryId: params["repositoryId"],
              branch: body.branch,
              fullRebuild: body.full_rebuild ?? true,
            });

            ensureRunnerStarted();
            return ok(toJobResponse(job), 202);
          },
        { rateLimitPerMinute: 10 },
      ),
    },
  },
});
