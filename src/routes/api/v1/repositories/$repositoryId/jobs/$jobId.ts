/**
 * Index job status. Polled by the UI to drive a progress indicator.
 *
 * Ownership is re-checked, so guessing a job id from another session returns
 * 404 rather than another user's job.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/jobs/$jobId")({
  server: {
    handlers: {
      GET: defineRoute<{ repositoryId: string; jobId: string }>(
        "/api/v1/repositories/$repositoryId/jobs/$jobId",
        ({ ok }) =>
          async ({ session, params }) => {
            const [{ getJob, toJobResponse }] = await Promise.all([
              import("@/server/services/indexing/job-service"),
            ]);
            const job = await getJob(session.id, params["repositoryId"], params["jobId"]);
            return ok(toJobResponse(job));
          },
        { requireGitHub: true, rateLimitPerMinute: 120 },
      ),
    },
  },
});
