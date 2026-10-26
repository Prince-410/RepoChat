/**
 * Lexical code search over the index.
 *
 * Uses the `fn_search_chunks_lexical` RPC, which runs `websearch_to_tsquery`
 * so arbitrary user syntax never raises an error, and which enforces session
 * ownership inside the database.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

interface LexicalRow {
  id: string;
  file_id: string;
  path: string;
  language: string | null;
  start_line: number;
  end_line: number;
  symbol_name: string | null;
  symbol_kind: string | null;
  text: string;
  commit_sha: string;
  similarity: number;
}

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/search")({
  server: {
    handlers: {
      GET: defineRoute<{ repositoryId: string }>(
        "/api/v1/repositories/$repositoryId/search",
        ({ ok, queryParam }) =>
          async ({ session, params, url }) => {
            const [{ loadRow }, { getDb }, { AppError }] = await Promise.all([
              import("@/server/services/github/repository-service"),
              import("@/server/db/supabase"),
              import("@/server/core/errors"),
            ]);

            const query = (queryParam(url, "q") ?? "").trim();
            if (query.length < 2) {
              throw new AppError("BAD_REQUEST", {
                message: "Enter at least two characters to search.",
              });
            }

            const repository = await loadRow(session.id, params["repositoryId"]);
            const commitSha = repository.indexed_commit_sha;
            if (!commitSha) throw new AppError("REPOSITORY_NOT_INDEXED");

            const branch = repository.selected_branch ?? repository.default_branch;
            const topK = Math.min(Number(url.searchParams.get("limit") ?? "20") || 20, 50);

            const { data, error } = await getDb().rpc("fn_search_chunks_lexical", {
              p_session_id: session.id,
              p_repository_id: repository.id,
              p_branch: branch,
              p_commit_sha: commitSha,
              p_query: query,
              p_top_k: topK,
              p_path_prefix: queryParam(url, "path") ?? null,
            });

            if (error) {
              throw new AppError("INTERNAL_ERROR", {
                logReason: `lexical search failed: ${error.message}`,
              });
            }

            const rows = (data ?? []) as LexicalRow[];

            return ok({
              results: rows.map((row) => ({
                path: row.path,
                start_line: row.start_line,
                end_line: row.end_line,
                language: row.language,
                symbol_name: row.symbol_name,
                snippet: row.text.slice(0, 1200),
                commit_sha: row.commit_sha,
                score: Number(row.similarity ?? 0),
              })),
              query,
            });
          },
        { requireGitHub: true, rateLimitPerMinute: 60 },
      ),
    },
  },
});
