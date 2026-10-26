/**
 * Indexing: enqueue a job for a repository.
 *
 * One endpoint covers both modes, chosen by `full_rebuild`:
 *
 *  - incremental (default) - files whose content hash is unchanged keep their
 *    existing chunks and vectors, so a one-line change costs one blob fetch
 *    and one embedding batch instead of re-reading the repository
 *  - full rebuild - discards the existing vectors and re-derives everything,
 *    which is what you want after an embedding-model change
 *
 * There is deliberately no separate `/index` path. A literal `/index` segment
 * cannot be expressed in this directory without colliding with the route that
 * serves the bare repository URL - see the note in `./index.ts`.
 *
 * Every handler returns immediately. A repository of any size is processed by
 * the background worker, never inside this request.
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

            // An empty body is a valid incremental sync: `readJson` parses an
            // empty string as `{}`. A malformed, oversized or wrongly typed
            // body is still the caller's mistake and must not silently become
            // a full sync with default parameters.
            const body = await readJson(
              request,
              z.object({
                branch: z.string().min(1).max(255).optional(),
                full_rebuild: z.boolean().optional(),
              }),
            );

            const job = await enqueueIndexJob({
              sessionId: session.id,
              repositoryId: params["repositoryId"],
              branch: body.branch,
              fullRebuild: body.full_rebuild ?? false,
            });

            ensureRunnerStarted();
            return ok(toJobResponse(job), 202);
          },
        // Indexing is the most GitHub-intensive operation this service
        // performs - roughly one API call per indexable file.
        { requireGitHub: true, rateLimitPerMinute: 10 },
      ),
    },
  },
});
