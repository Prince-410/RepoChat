/**
 * Liveness: answers as long as the process can serve HTTP. Deliberately does
 * not touch the database - a slow database must not cause an orchestrator to
 * kill an otherwise healthy process.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/health/live")({
  server: {
    handlers: {
      GET: defineRoute(
        "/api/v1/health/live",
        ({ ok }) =>
          async () =>
            ok({ status: "alive" }),
        { requiresSession: false },
      ),
    },
  },
});
