/**
 * Readiness: reports whether the dependencies a request actually needs are
 * usable. Returns 503 when persistence is unavailable so a platform health
 * check can drain the instance, and 200 with an `issues` list when the server
 * is running but a feature is not yet configured.
 *
 * The issue list names the missing environment variables and never their
 * values, so the response is safe to expose and to paste into a bug report.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/health/ready")({
  server: {
    handlers: {
      GET: defineRoute(
        "/api/v1/health/ready",
        ({ ok }) =>
          async ({ requestId }) => {
            const [{ ConfigError, describeReadiness, getServerEnv }, { getDb }, { logger }] =
              await Promise.all([
                import("@/server/config/env"),
                import("@/server/db/supabase"),
                import("@/server/core/logger"),
              ]);

            let env;
            try {
              env = getServerEnv();
            } catch (error) {
              return ok(
                {
                  status: "not_ready",
                  issues: [
                    {
                      feature: "configuration",
                      variables: [],
                      message:
                        error instanceof ConfigError
                          ? error.message
                          : "Invalid server configuration.",
                    },
                  ],
                  request_id: requestId,
                },
                503,
              );
            }

            const readiness = describeReadiness(env);
            if (!readiness.databaseConfigured) {
              return ok(
                { status: "not_ready", issues: readiness.issues, request_id: requestId },
                503,
              );
            }

            try {
              const { error } = await getDb().from("app_sessions").select("id").limit(1);
              if (error) throw new Error(error.message);
            } catch (cause) {
              logger.warn("readiness.database_unreachable", {
                requestId,
                detail: cause instanceof Error ? cause.message : "unknown",
              });
              return ok(
                {
                  status: "not_ready",
                  issues: [
                    ...readiness.issues,
                    {
                      feature: "database",
                      variables: ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"],
                      message: "The database did not answer the readiness probe.",
                    },
                  ],
                  request_id: requestId,
                },
                503,
              );
            }

            return ok({
              status: readiness.issues.length === 0 ? "ready" : "degraded",
              database: "reachable",
              features: {
                answer_generation: readiness.llmConfigured,
                indexing: readiness.embeddingConfigured,
                github_private_repositories: readiness.githubOAuthConfigured,
              },
              issues: readiness.issues,
              request_id: requestId,
            });
          },
        { requiresSession: false },
      ),
    },
  },
});
