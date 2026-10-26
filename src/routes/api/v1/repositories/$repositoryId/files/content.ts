/**
 * Read an indexed source file.
 *
 * Serves the stored chunk text rather than refetching from GitHub, so what the
 * user reads is exactly what the index was built from at the indexed commit.
 *
 * The path is normalised and validated before use, and repository ownership is
 * checked first, so this cannot read arbitrary files or traverse outside the
 * repository. `ref` may only narrow to the already-indexed commit - it can
 * never pull unindexed content.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";

const MAX_RENDER_BYTES = 400_000;

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/files/content")({
  server: {
    handlers: {
      GET: defineRoute<{ repositoryId: string }>(
        "/api/v1/repositories/$repositoryId/files/content",
        ({ ok, queryParam }) =>
          async ({ session, params, url }) => {
            const [
              { loadRow },
              { getDb },
              { normalizeRepoPath },
              { detectLanguage },
              { reassembleLines },
              { AppError },
            ] = await Promise.all([
              import("@/server/services/github/repository-service"),
              import("@/server/db/supabase"),
              import("@/server/services/github/identifiers"),
              import("@/server/ingestion/language"),
              import("@/server/ingestion/reassemble"),
              import("@/server/core/errors"),
            ]);

            const rawPath = queryParam(url, "path");
            if (!rawPath) {
              throw new AppError("BAD_REQUEST", {
                message: "A path query parameter is required.",
              });
            }

            // Throws InvalidIdentifier (a 400 AppError) for traversal attempts.
            const path = normalizeRepoPath(rawPath);

            const repository = await loadRow(session.id, params["repositoryId"]);
            const commitSha = repository.indexed_commit_sha;
            if (!commitSha) throw new AppError("REPOSITORY_NOT_INDEXED");

            const branch = repository.selected_branch ?? repository.default_branch;
            const ref = queryParam(url, "ref");
            if (ref && ref !== commitSha && ref !== branch) {
              throw new AppError("BAD_REQUEST", {
                message: "Only the indexed commit can be read.",
              });
            }

            const { data } = await getDb()
              .from("code_files")
              .select("path, language, line_count, size_bytes")
              .eq("repository_id", repository.id)
              .eq("branch", branch)
              .eq("commit_sha", commitSha)
              .eq("path", path)
              .maybeSingle();

            const file = data as {
              path: string;
              language: string | null;
              line_count: number;
              size_bytes: number;
            } | null;

            if (!file) {
              throw new AppError("NOT_FOUND", { message: "That file is not in the index." });
            }
            if (file.size_bytes > MAX_RENDER_BYTES) {
              throw new AppError("PAYLOAD_TOO_LARGE", {
                message: "This file is too large to display.",
              });
            }

            // Chunks overlap, so concatenating them would repeat text. Rebuild
            // the file by walking the chunks and advancing a line cursor.
            const { data: chunkRows } = await getDb()
              .from("code_chunks")
              .select("start_line, end_line, text")
              .eq("repository_id", repository.id)
              .eq("commit_sha", commitSha)
              .eq("path", path)
              .order("start_line", { ascending: true });

            const chunks = (chunkRows ?? []) as {
              start_line: number;
              end_line: number;
              text: string;
            }[];

            const content = reassembleLines(chunks);
            const truncated = content.length > MAX_RENDER_BYTES;

            return ok({
              path: file.path,
              branch,
              commit_sha: commitSha,
              language: file.language ?? detectLanguage(path) ?? null,
              line_count: file.line_count,
              content: truncated ? content.slice(0, MAX_RENDER_BYTES) : content,
              truncated,
            });
          },
        { requireGitHub: true, rateLimitPerMinute: 120 },
      ),
    },
  },
});
