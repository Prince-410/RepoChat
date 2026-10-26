/**
 * Registers the public demo repository for this session.
 *
 * Requires a signed-in GitHub session: the demo repository is fetched with the
 * session's own credential, and every registered repository belongs to an
 * authenticated user.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/repositories/demo")({
  server: {
    handlers: {
      POST: defineRoute(
        "/api/v1/repositories/demo",
        ({ ok }) =>
          async ({ session }) => {
            const [{ ensureDemoRepository }] = await Promise.all([
              import("@/server/services/github/repository-service"),
            ]);
            return ok(await ensureDemoRepository(session.id), 201);
          },
        { requireGitHub: true, rateLimitPerMinute: 10 },
      ),
    },
  },
});
