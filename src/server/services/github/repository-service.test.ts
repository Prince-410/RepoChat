// @vitest-environment node
/**
 * Repository registration rules.
 *
 * Reconnecting GitHub refreshes upstream metadata, but the branch a user chose
 * must survive that refresh. Replacing it with the upstream default silently
 * changes which snapshot the next sync builds.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  existing: undefined as Record<string, unknown> | undefined,
  updatePatch: undefined as Record<string, unknown> | undefined,
  upserted: false,
}));

vi.mock("../../config/env", () => ({
  getServerEnv: () => ({ GITHUB_DEMO_REPO: "acme/widget" }),
}));

vi.mock("../../db/supabase", () => ({
  getDb: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: state.existing ?? null, error: null }),
          }),
        }),
      }),
      update: (patch: Record<string, unknown>) => {
        state.updatePatch = patch;
        return {
          eq: () => ({
            eq: () => ({
              select: () => ({
                single: async () => ({
                  data: { ...(state.existing ?? {}), ...patch },
                  error: null,
                }),
              }),
            }),
          }),
        };
      },
      upsert: (values: Record<string, unknown>) => {
        state.upserted = true;
        const row = {
          id: "demo-repo",
          github_repo_id: 111,
          owner: "acme",
          name: "widget",
          full_name: "acme/widget",
          description: "A widget",
          visibility: "public",
          default_branch: "main",
          selected_branch: "main",
          indexed_commit_sha: null,
          status: "not_indexed",
          status_message: null,
          last_sync_at: null,
          last_error_code: null,
          files_indexed: 0,
          chunks_indexed: 0,
          lines_indexed: 0,
          is_demo: true,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
          ...values,
        };
        return {
          select: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
            single: async () => ({ data: row, error: null }),
          }),
        };
      },
    }),
  }),
  requireOk: (value: { data: unknown; error: unknown }) => value.data,
}));

vi.mock("./connection-service", () => ({
  getActiveConnectionId: async () => "conn-1",
  requireActiveCredential: async () => ({
    connectionId: "conn-1",
    login: "acme",
    token: "user-token",
  }),
  requireRepositoryToken: async () => "user-token",
}));

vi.mock("./client", () => ({ GitHubClient: class {} }));

const { registerRepository, ensureDemoRepository } = await import("./repository-service");

const upstream = {
  id: 111,
  name: "widget",
  full_name: "acme/widget",
  description: "A widget",
  private: false,
  default_branch: "main",
  owner: { login: "acme" },
};

function github(overrides: Record<string, unknown> = {}) {
  return {
    getRepository: async () => ({ data: { ...upstream, ...overrides } }),
  } as never;
}

beforeEach(() => {
  state.existing = undefined;
  state.updatePatch = undefined;
  state.upserted = false;
});

describe("registerRepository", () => {
  it("refreshes metadata without resetting a chosen branch", async () => {
    state.existing = {
      id: "repo-1",
      github_repo_id: 111,
      owner: "acme",
      name: "widget",
      full_name: "acme/widget",
      description: "old description",
      visibility: "public",
      default_branch: "main",
      selected_branch: "develop",
      indexed_commit_sha: "commit-1",
      status: "ready",
      status_message: null,
      last_sync_at: null,
      last_error_code: null,
      files_indexed: 1,
      chunks_indexed: 1,
      lines_indexed: 1,
      is_demo: false,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    };

    const result = await registerRepository(
      "session-1",
      { owner: "acme", repo: "widget" },
      { github: github({ description: "new description" }) },
    );

    expect(state.upserted).toBe(false);
    expect(state.updatePatch).toBeDefined();
    expect(state.updatePatch).not.toHaveProperty("selected_branch");
    expect(state.updatePatch?.["description"]).toBe("new description");
    expect(result.selected_branch).toBe("develop");
  });
});

describe("ensureDemoRepository", () => {
  it("refuses an archived demo repository", async () => {
    await expect(
      ensureDemoRepository("session-1", { github: github({ archived: true }) }),
    ).rejects.toMatchObject({ code: "CONFIG_INVALID" });
  });

  it("still accepts an active public demo repository", async () => {
    // Keep the guard narrow: archived is the new refusal, not public itself.
    await expect(
      ensureDemoRepository("session-1", { github: github({ archived: false }) }),
    ).resolves.toBeDefined();
  });
});
