/**
 * GitHub webhook receiver.
 *
 * Re-indexes a repository when someone pushes to a branch a session has
 * indexed, so answers stop being stale without the user doing anything.
 *
 * This is the one endpoint that runs **without a session** and **without the
 * same-origin assertion**. Both are correct here and nowhere else:
 *
 *  - GitHub sends no cookie, and one must not be minted for it
 *  - GitHub sends no `Origin` and cannot set `x-repochat-request`
 *
 * In their place the request carries an HMAC over its raw body, verified before
 * the body is parsed and before anything is written. `skipCsrf` is therefore
 * only ever correct on a route with its own authenticator - see
 * `ApiRouteOptions`.
 *
 *   - GitHub repo settings → Webhooks → Add webhook
 *   - Payload URL: https://<your-domain>/api/v1/github/webhook
 *   - Content type: application/json
 *   - Secret: the same value as GITHUB_WEBHOOK_SECRET
 *   - Events: "Just the push event"
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/github/webhook")({
  server: {
    handlers: {
      POST: defineRoute(
        "/api/v1/github/webhook",
        ({ ok }) =>
          async ({ request, requestId }) => {
            const [{ handlePushDelivery }, { AppError }] = await Promise.all([
              import("@/server/services/github/webhook"),
              import("@/server/core/errors"),
            ]);

            // Read once, as text. The HMAC covers these exact bytes; parsing
            // and re-serializing would change them and break verification.
            let raw: string;
            try {
              raw = await request.text();
            } catch {
              throw new AppError("BAD_REQUEST", { message: "Could not read the request body." });
            }

            // GitHub sends this as an event header. `ping` is what GitHub
            // delivers when the hook is created, and answering it is how the
            // owner finds out the URL and secret are right.
            const eventType = request.headers.get("x-github-event") ?? "push";

            if (eventType === "ping") {
              return ok({ ok: true, zen: "Answering a ping.", request_id: requestId });
            }

            if (eventType !== "push") {
              // Acknowledged rather than refused: GitHub retries anything that
              // is not 2xx, and an unhandled event type is not our problem to
              // retry.
              return ok({ ok: true, ignored: eventType, request_id: requestId });
            }

            const result = await handlePushDelivery(
              raw,
              request.headers.get("x-hub-signature-256"),
            );

            return ok({ ok: true, request_id: requestId, ...result });
          },
        {
          // No session and no cookie: GitHub is the caller.
          requiresSession: false,
          // Authenticated by HMAC over the body instead. See the file header.
          skipCsrf: true,
          // GitHub retries aggressively; a tight limit here mostly serves to
          // stop a misconfigured hook from looping.
          rateLimitPerMinute: 60,
          logClientAddress: true,
        },
      ),
    },
  },
});
