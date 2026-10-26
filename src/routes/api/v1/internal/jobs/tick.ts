/**
 * Drains the index queue once.
 *
 * Protected by a shared secret, not a session cookie: it is called by a
 * scheduler, not a browser, so there is no user to authorize. Rate limited and
 * idempotent - calling it twice in a row does nothing the second time.
 *
 * Required when `INDEX_WORKER_ENABLED=false`, which is the expected
 * configuration on request-driven platforms such as Cloudflare Workers.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/internal/jobs/tick")({
  server: {
    handlers: {
      POST: defineRoute(
        "/api/v1/internal/jobs/tick",
        ({ ok, readJson, z }) =>
          async ({ request }) => {
            const [{ getServerEnv }, { tickOnce }, { AppError }, { timingSafeEqualHex }] =
              await Promise.all([
                import("@/server/config/env"),
                import("@/server/workers/runner"),
                import("@/server/core/errors"),
                import("@/server/core/crypto"),
              ]);

            const env = getServerEnv();
            const secret = env.INTERNAL_JOB_TICK_SECRET;
            if (!secret) {
              throw new AppError("CONFIG_INVALID", {
                logReason: "INTERNAL_JOB_TICK_SECRET is not set",
              });
            }

            // Accept either an Authorization bearer or a body field, so a
            // scheduler can use whichever is easier.
            const authorization = request.headers.get("authorization") ?? "";
            const bearer = authorization.replace(/^Bearer\s+/i, "");
            let provided = bearer;

            if (!provided) {
              const body = await readJson(
                request,
                z.object({ secret: z.string().optional() }).partial(),
              ).catch(() => ({}) as { secret?: string });
              provided = body.secret ?? "";
            }

            if (!timingSafeEqualHex(provided, secret)) {
              throw new AppError("FORBIDDEN", {
                message: "Invalid tick credential.",
                logReason: "internal job tick called with a bad secret",
              });
            }

            const result = await tickOnce();
            return ok(result);
          },
        { requiresSession: false, skipCsrf: true, rateLimitPerMinute: 60 },
      ),
    },
  },
});
