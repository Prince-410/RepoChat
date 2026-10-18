/**
 * Registers the public demo repository for this session.
 *
 * Works with no GitHub connection at all, because the demo repository is public
 * and is fetched through the unauthenticated API. This is what lets a visitor
 * try the product before creating an account.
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
        { rateLimitPerMinute: 10 },
      ),
    },
  },
});
