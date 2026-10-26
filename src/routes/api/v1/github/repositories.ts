/**
 * Repositories the connected GitHub account can see, for the picker.
 *
 * Returns 403 (via GITHUB_PERMISSION_DENIED) when no GitHub connection exists,
 * rather than an empty list - an empty list would read as "you have no
 * repositories" rather than "you are not connected".
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/github/repositories")({
  server: {
    handlers: {
      GET: defineRoute(
        "/api/v1/github/repositories",
        ({ ok, pagination }) =>
          async ({ session, url }) => {
            const [{ listAvailableFromGitHub }, { isOAuthConfigured }] = await Promise.all([
              import("@/server/services/github/repository-service"),
              import("@/server/services/github/oauth"),
            ]);

            if (!isOAuthConfigured()) {
              return ok({ items: [], limit: 0, offset: 0, oauth_configured: false });
            }

            const page = Number(url.searchParams.get("page") ?? "1");
            const limit = pagination(url, 30, 100);
            const result = await listAvailableFromGitHub(session.id, {
              page: Number.isFinite(page) && page > 0 ? page : 1,
              perPage: limit.limit,
            });

            return ok({
              items: result.items,
              limit: limit.limit,
              offset: limit.offset,
              oauth_configured: true,
            });
          },
        { requireGitHub: true, rateLimitPerMinute: 30 },
      ),
    },
  },
});
