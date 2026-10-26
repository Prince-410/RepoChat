/**
 * Real index statistics for a repository.
 *
 * Every number here is computed from the indexed tables. Nothing is estimated
 * and nothing is hard-coded - the previous UI showed a literal "42 files".
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

interface LanguageRow {
  language: string | null;
  files: number;
  lines: number;
}

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/stats")({
  server: {
    handlers: {
      GET: defineRoute<{ repositoryId: string }>(
        "/api/v1/repositories/$repositoryId/stats",
        ({ ok }) =>
          async ({ session, params }) => {
            const [{ loadRow, toSummary }, { getDb }] = await Promise.all([
              import("@/server/services/github/repository-service"),
              import("@/server/db/supabase"),
            ]);

            const repository = await loadRow(session.id, params["repositoryId"]);
            const db = getDb();

            // Only report on the commit that is actually indexed, otherwise the
            // numbers would mix two snapshots.
            const branch = repository.selected_branch ?? repository.default_branch;
            const commitSha = repository.indexed_commit_sha;

            let files = 0;
            let chunks = 0;
            let lines = 0;
            let bytes = 0;
            let languages: LanguageRow[] = [];

            if (commitSha) {
              const [filesResult, chunksResult, languagesResult] = await Promise.all([
                db
                  .from("code_files")
                  .select("id, language, line_count, size_bytes", { count: "exact" })
                  .eq("repository_id", repository.id)
                  .eq("branch", branch)
                  .eq("commit_sha", commitSha),
                db
                  .from("code_chunks")
                  .select("id", { count: "exact", head: true })
                  .eq("repository_id", repository.id)
                  .eq("commit_sha", commitSha),
                db
                  .from("code_files")
                  .select("language, line_count, size_bytes")
                  .eq("repository_id", repository.id)
                  .eq("branch", branch)
                  .eq("commit_sha", commitSha),
              ]);

              files = filesResult.count ?? 0;
              chunks = chunksResult.count ?? 0;

              const rows = (languagesResult.data ?? []) as {
                language: string | null;
                line_count: number;
                size_bytes: number;
              }[];

              const byLanguage = new Map<string, LanguageRow>();
              for (const row of rows) {
                const key = row.language ?? "unknown";
                const existing = byLanguage.get(key) ?? { language: key, files: 0, lines: 0 };
                existing.files += 1;
                existing.lines += row.line_count ?? 0;
                byLanguage.set(key, existing);
              }

              languages = [...byLanguage.values()].sort((a, b) => b.lines - a.lines);
              lines = rows.reduce((total, row) => total + (row.line_count ?? 0), 0);
              bytes = rows.reduce((total, row) => total + (row.size_bytes ?? 0), 0);
            }

            return ok({
              files_indexed: files,
              chunks_indexed: chunks,
              lines_indexed: lines,
              bytes_indexed: bytes,
              languages: languages.slice(0, 12),
              last_sync_at: repository.last_sync_at,
              indexed_commit_sha: commitSha,
            });
          },
        { requireGitHub: true, rateLimitPerMinute: 60 },
      ),
    },
  },
});
