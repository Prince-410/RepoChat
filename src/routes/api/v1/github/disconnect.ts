/**
 * Removes the stored GitHub credential for this session.
 *
 * Repositories and chats are deliberately kept: they belong to the session,
 * not to the GitHub identity, and a user who disconnects may still want to read
 * previous answers. Indexed content for a *private* repository is deleted,
 * because the authorization to hold it has been withdrawn.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

export const Route = createFileRoute("/api/v1/github/disconnect")({
  server: {
    handlers: {
      POST: defineRoute("/api/v1/github/disconnect", ({ ok }) => async ({ session }) => {
        const [{ disconnect }, { getDb }] = await Promise.all([
          import("@/server/services/github/connection-service"),
          import("@/server/db/supabase"),
        ]);

        const removed = await disconnect(session.id);

        // Drop private repositories (and, by cascade, their chunks) because the
        // permission that justified storing them no longer exists.
        const db = getDb();
        const { data: privateRepos } = await db
          .from("repositories")
          .select("id")
          .eq("session_id", session.id)
          .neq("visibility", "public");

        for (const repo of privateRepos ?? []) {
          await db
            .from("repositories")
            .delete()
            .eq("id", repo["id"] as string)
            .eq("session_id", session.id);
        }

        return ok({
          disconnected: removed,
          removed_private_repositories: (privateRepos ?? []).length,
        });
      }),
    },
  },
});
