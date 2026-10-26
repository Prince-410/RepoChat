// @vitest-environment node
/**
 * Retrieval provenance.
 *
 * Only one branch is indexed per repository. A request naming a different
 * branch must be refused before any search runs, because searching the indexed
 * branch and labelling the result with the requested branch would fabricate
 * provenance.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const maybeSingle = vi.fn();
const rpc = vi.fn();

vi.mock("../core/session", () => ({
  assertRepositoryOwnership: async () => undefined,
}));

vi.mock("../db/supabase", () => ({
  getDb: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle }),
        }),
      }),
    }),
    rpc,
  }),
}));

const { retrieve } = await import("./service");

beforeEach(() => {
  maybeSingle.mockReset();
  rpc.mockReset();
  maybeSingle.mockResolvedValue({
    data: {
      selected_branch: "main",
      default_branch: "main",
      indexed_commit_sha: "commit-1",
    },
    error: null,
  });
});

const base = {
  sessionId: "session-1",
  repositoryId: "repo-1",
  question: "How does authentication work?",
};

describe("branch-scoped retrieval", () => {
  it("refuses a branch that is not the indexed branch", async () => {
    await expect(retrieve({ ...base, branch: "develop" })).rejects.toMatchObject({
      code: "CONFLICT",
    });

    // Nothing may have been searched: an empty result would look like an
    // honest "no matches" answer for a branch that was never indexed.
    expect(rpc).not.toHaveBeenCalled();
  });

  it("falls back to the default branch when no selection is stored", async () => {
    maybeSingle.mockResolvedValue({
      data: {
        selected_branch: null,
        default_branch: "trunk",
        indexed_commit_sha: "commit-1",
      },
      error: null,
    });

    await expect(retrieve({ ...base, branch: "main" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("refuses retrieval from a repository with no index", async () => {
    maybeSingle.mockResolvedValue({
      data: {
        selected_branch: "main",
        default_branch: "main",
        indexed_commit_sha: null,
      },
      error: null,
    });

    await expect(retrieve({ ...base, branch: "main" })).rejects.toMatchObject({
      code: "REPOSITORY_NOT_INDEXED",
    });
  });
});
