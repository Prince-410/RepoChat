/**
 * A single repository: its details, and its removal.
 *
 * This file occupies the *index* slot of the `$repositoryId/` directory, so the
 * path it serves is the bare repository URL. That placement is deliberate: see
 * the note at the bottom about why nothing else may claim this slot.
 *
 * Every handler re-checks ownership inside the service layer rather than
 * trusting the id from the URL.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

interface RepoParams {
  repositoryId: string;
}

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/")({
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
        { requireGitHub: true, rateLimitProfile: "read" },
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
        // Deleting a repository destroys its index and every answer derived
        // from it, so it is deliberately the slowest write in the API.
        { requireGitHub: true, rateLimitProfile: "strict" },
      ),
    },
  },
});

// NOTE ON FILE PLACEMENT
// ----------------------
// This directory cannot contain both `$repositoryId.ts` and an `index.ts` that
// serves a different URL. A route file `X.ts` sitting beside directory `X/`
// becomes the layout route for that directory, and a sibling `index.ts`
// becomes its index child - which registers the bare path and shadows the
// layout's own handlers. When that happened, `GET`/`DELETE
// /api/v1/repositories/:id` silently fell through to the SPA shell, returned
// the HTML app with a 200, and looked like a successful write.
//
// The full-rebuild endpoint therefore lives at `sync.ts` with
// `full_rebuild: true` rather than at a literal `/index` path, which cannot be
// expressed here. `src/test/route-conventions.test.ts` fails if this
// arrangement is ever reintroduced.
