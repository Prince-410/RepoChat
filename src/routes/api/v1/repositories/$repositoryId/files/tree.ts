/**
 * The indexed file tree.
 *
 * Built from `code_files`, so it reflects what was actually indexed rather than
 * what exists on GitHub. A file excluded as binary or too large is absent -
 * which is honest, because it genuinely is not searchable.
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineRoute } from "@/server/core/route";
import type { TreeNode } from "@/lib/api/types";

interface FileRow {
  path: string;
  language: string | null;
  size_bytes: number;
}

export const Route = createFileRoute("/api/v1/repositories/$repositoryId/files/tree")({
  server: {
    handlers: {
      GET: defineRoute<{ repositoryId: string }>(
        "/api/v1/repositories/$repositoryId/files/tree",
        ({ ok }) =>
          async ({ session, params }) => {
            const [{ loadRow }, { getDb }] = await Promise.all([
              import("@/server/services/github/repository-service"),
              import("@/server/db/supabase"),
            ]);

            const repository = await loadRow(session.id, params["repositoryId"]);
            const branch = repository.selected_branch ?? repository.default_branch;

            const { data } = await getDb()
              .from("code_files")
              .select("path, language, size_bytes")
              .eq("repository_id", repository.id)
              .eq("branch", branch)
              .order("path", { ascending: true });

            const rows = (data ?? []) as FileRow[];
            const root: TreeNode = {
              name: repository.name,
              path: "",
              kind: "directory",
              children: [],
            };

            // Insert each path, creating directory nodes as needed.
            for (const row of rows) {
              const segments = row.path.split("/");
              let cursor = root;
              let accumulated = "";

              for (let i = 0; i < segments.length; i += 1) {
                const segment = segments[i] as string;
                accumulated = accumulated === "" ? segment : `${accumulated}/${segment}`;
                const isLeaf = i === segments.length - 1;

                if (!isLeaf) {
                  let next = cursor.children?.find(
                    (child) => child.kind === "directory" && child.name === segment,
                  );
                  if (!next) {
                    next = { name: segment, path: accumulated, kind: "directory", children: [] };
                    cursor.children = cursor.children ?? [];
                    cursor.children.push(next);
                  }
                  cursor = next;
                } else {
                  cursor.children = cursor.children ?? [];
                  const existing = cursor.children.find((child) => child.path === accumulated);
                  if (existing) {
                    existing.kind = "file";
                  } else {
                    cursor.children.push({
                      name: segment,
                      path: accumulated,
                      kind: "file",
                    });
                  }
                }
              }
            }

            return ok({ root, file_count: rows.length });
          },
        { requireGitHub: true, rateLimitPerMinute: 60 },
      ),
    },
  },
});
