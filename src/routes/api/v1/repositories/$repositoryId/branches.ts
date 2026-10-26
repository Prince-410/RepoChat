/**
 * Branch discovery for a registered repository.
 *
 * Access is re-confirmed against the GitHub API on every call, always using the
 * calling session's own stored credential. A repository whose visibility
 * changed to private since registration therefore starts failing immediately
 * rather than serving stale indexed content.
 *
 * The client's abort signal is forwarded, so closing the browser tab does not
 * leave an upstream GitHub call running.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

interface RepoParams {
  repositoryId: string;
}

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/branches")({
  server: {
    handlers: {
      GET: defineRoute<RepoParams>(
        "/api/v1/repositories/$repositoryId/branches",
        ({ ok }) =>
          async ({ session, params, request }) => {
            const [{ listBranches }, { GitHubClient }] = await Promise.all([
              import("@/server/services/github/repository-service"),
              import("@/server/services/github/client"),
            ]);

            return ok(
              await listBranches(
                session.id,
                params["repositoryId"],
                new GitHubClient({ timeoutMs: 10_000 }),
                request.signal,
              ),
            );
          },
        { requireGitHub: true, rateLimitPerMinute: 30 },
      ),
    },
  },
});
