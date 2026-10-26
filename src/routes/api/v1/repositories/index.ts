/**
 * Repositories registered to the current session.
 *
 * Scoped by `session_id` at the query level, so one session can never see
 * another's repositories regardless of what it asks for.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/repositories/")({
  server: {
    handlers: {
      GET: defineRoute(
        "/api/v1/repositories",
        ({ ok, pagination }) =>
          async ({ session, url }) => {
            const [{ listRepositories }] = await Promise.all([
              import("@/server/services/github/repository-service"),
            ]);
            return ok(await listRepositories(session.id, pagination(url, 25, 100)));
          },
        { requireGitHub: true, rateLimitProfile: "read" },
      ),

      /**
       * Registers a repository the caller can already reach on GitHub.
       *
       * The body names a repository by `owner`/`repo` or by verified GitHub
       * id; either way GitHub is consulted before anything is stored, so a
       * caller cannot register a repository they cannot read.
       */
      POST: defineRoute(
        "/api/v1/repositories",
        ({ ok, readJson, z }) =>
          async ({ request, session }) => {
            const [{ registerRepository }] = await Promise.all([
              import("@/server/services/github/repository-service"),
            ]);

            const schema = z.union([
              z.object({
                owner: z.string().min(1).max(100),
                repo: z.string().min(1).max(100),
              }),
              z.object({ github_repo_id: z.number().int().positive() }),
            ]);

            const body = await readJson(request, schema);
            const input =
              "github_repo_id" in body
                ? { githubRepoId: body.github_repo_id }
                : { owner: body.owner, repo: body.repo };
            return ok(await registerRepository(session.id, input), 201);
          },
        { requireGitHub: true, rateLimitPerMinute: 10 },
      ),
    },
  },
});
