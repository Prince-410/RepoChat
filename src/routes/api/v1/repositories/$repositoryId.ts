/**
 * A single repository's details, branch list, or removal.
 *
 * Every handler re-checks ownership inside the service layer rather than
 * trusting the id from the URL.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

interface RepoParams {
  repositoryId: string;
}

export const Route = createFileRoute("/api/v1/repositories/$repositoryId")({
  server: {
    handlers: {
      GET: defineRoute<RepoParams>(
        "/api/v1/repositories/$repositoryId",
        ({ ok }) =>
          async ({ session, params }) => {
            const [{ getRepository }] = await Promise.all([
              import("@/server/services/github/repository-service"),
            ]);
            return ok(await getRepository(session.id, params["repositoryId"]));
          },
      ),

      DELETE: defineRoute<RepoParams>(
        "/api/v1/repositories/$repositoryId",
        ({ ok }) =>
          async ({ session, params }) => {
            const [{ removeRepository }] = await Promise.all([
              import("@/server/services/github/repository-service"),
            ]);
            // Cascades to chunks, embeddings, files and job history.
            await removeRepository(session.id, params["repositoryId"]);
            return ok({ removed: true });
          },
        { rateLimitPerMinute: 10 },
      ),
    },
  },
});
