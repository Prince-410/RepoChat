import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { RepositorySummary } from "@/lib/api/types";
import type { AppStateContextValue } from "./useAppState";

const { MockApiError, mockApi, navigateMock } = vi.hoisted(() => {
  class MockApiError extends Error {
    code = "INTERNAL_ERROR";
    status = 500;
    isAborted = false;
  }

  return {
    MockApiError,
    navigateMock: vi.fn(async () => undefined),
    mockApi: {
      github: {
        status: vi.fn(),
        addAccountUrl: vi.fn(() => "/api/v1/github/connect"),
        activate: vi.fn(),
        removeAccount: vi.fn(),
        disconnect: vi.fn(),
      },
      repositories: {
        list: vi.fn(),
        get: vi.fn(),
        stats: vi.fn(),
        tree: vi.fn(),
        branches: vi.fn(),
        addDemo: vi.fn(),
        add: vi.fn(),
      },
      chats: {
        list: vi.fn(),
        get: vi.fn(),
        remove: vi.fn(),
        create: vi.fn(),
      },
      indexing: {
        sync: vi.fn(),
        job: vi.fn(),
      },
      ask: {
        stream: vi.fn(),
      },
    },
  };
});

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
  useRouterState: <T,>(options: { select: (state: { location: { pathname: string } }) => T }) =>
    options.select({ location: { pathname: "/app" } }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/api/client", () => ({ api: mockApi, ApiError: MockApiError }));

import { AppStateProvider, useAppState } from "./useAppState";

function repository(id: string, name: string): RepositorySummary {
  return {
    id,
    owner: "octocat",
    name,
    full_name: `octocat/${name}`,
    description: null,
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
    is_demo: false,
  };
}

let latest: AppStateContextValue;

function Probe() {
  latest = useAppState();
  return null;
}

const repos = [repository("repo-a", "alpha"), repository("repo-b", "bravo")];

function renderWorkspace() {
  return render(
    <AppStateProvider>
      <Probe />
    </AppStateProvider>,
  );
}

async function selectRepository(id: string) {
  await act(async () => {
    latest.setActiveRepoById(id);
  });
  await waitFor(() => expect(latest.activeRepo?.id).toBe(id));
}

describe("indexing several repositories", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();

    mockApi.github.status.mockResolvedValue({
      connected: true,
      login: "octocat",
      oauth_configured: true,
      connect_url: null,
      accounts: [],
    });
    mockApi.repositories.list.mockResolvedValue({ items: repos });
    mockApi.repositories.get.mockImplementation(async (id: string) => {
      const found = repos.find((repo) => repo.id === id);
      if (!found) throw new Error("not found");
      return found;
    });
    mockApi.repositories.stats.mockResolvedValue(null);
    mockApi.repositories.tree.mockResolvedValue({ root: null });
    mockApi.repositories.branches.mockResolvedValue({ branches: ["main"] });
    mockApi.chats.list.mockResolvedValue({ items: [] });
    // The first job never finishes, which reproduces a repository that is
    // still indexing when the user acts on another one.
    mockApi.indexing.sync.mockImplementation(() => new Promise(() => undefined));
  });

  it("enqueues a second repository while another is still indexing", async () => {
    renderWorkspace();
    await waitFor(() => expect(latest.repositories).toHaveLength(2));

    await selectRepository("repo-a");
    await act(async () => {
      void latest.syncActiveRepo();
    });
    expect(mockApi.indexing.sync).toHaveBeenCalledWith("repo-a", "main", false);

    await selectRepository("repo-b");
    // repo-a is still indexing in the background; that must not mark repo-b as
    // busy, because its own Index button has nothing to do with repo-a's job.
    expect(latest.isSyncing).toBe(false);
    expect(latest.syncProgress).toBeNull();

    await act(async () => {
      void latest.syncActiveRepo();
    });
    expect(mockApi.indexing.sync).toHaveBeenCalledTimes(2);
    expect(mockApi.indexing.sync).toHaveBeenLastCalledWith("repo-b", "main", false);

    await waitFor(() => {
      expect(latest.isSyncing).toBe(true);
      expect(latest.syncProgress?.repositoryId).toBe("repo-b");
    });
  });

  it("does not enqueue the same repository twice", async () => {
    renderWorkspace();
    await waitFor(() => expect(latest.repositories).toHaveLength(2));

    await selectRepository("repo-a");
    await act(async () => {
      void latest.syncActiveRepo();
    });
    await act(async () => {
      void latest.syncActiveRepo();
    });

    expect(mockApi.indexing.sync).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith("This repository is already being indexed.");
  });
});
