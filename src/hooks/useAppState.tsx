"use client";

/**
 * The workspace's single bridge to the backend.
 *
 * Nothing here is simulated: repositories, chats, index jobs, file contents and
 * answers all come from the API. The only client-side derived state is layout
 * and routing, which is why the mock layer the workspace was built against is
 * gone.
 *
 * Two rules shape the implementation:
 *
 *  - A session without a GitHub connection cannot call the workspace endpoints,
 *    so bootstrap asks `/github/status` first and renders an honest connect
 *    state instead of firing a page of 401s.
 *  - SSE `delta` events are raw model JSON, not answer text. They are consumed
 *    for progress only; the rendered answer is always the verified `final`.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api/client";
import type {
  AskStreamEvent,
  ChatSummary,
  GitHubAccountSummary,
  GitHubRepositoryOption,
  GitHubStatus,
  Paginated,
  RepositorySummary,
} from "@/lib/api/types";
import type { Chat, ChatMessage, FileReference } from "@/types/chat";
import type { FileDetail } from "@/types/file";
import type { Repository } from "@/types/repository";
import {
  answerToChatMessage,
  fileGithubUrl,
  humanizeIndexStep,
  titleFromQuestion,
  toChatDetail,
  toChatSummary,
  toFileDetail,
  toRepository,
} from "@/lib/view-models";

const THEME_STORAGE_KEY = "repochat_theme_v1";
const ACTIVE_REPO_STORAGE_KEY = "repochat_active_repo_v1";
const DEFAULT_CHAT_TITLE = "New chat";
const JOB_POLL_MS = 1500;
const JOB_TIMEOUT_MS = 15 * 60_000;

export interface SyncProgress {
  repositoryId: string;
  step: string;
  percent: number;
  filesProcessed: number;
  filesDiscovered: number;
}

/** A conversation reached by direct link that belongs to a non-active account. */
export interface InactiveChat {
  id: string;
  title: string;
  connectionId: string | null;
  connectionLogin: string | null;
}

export interface AppStateContextValue {
  // Bootstrap & GitHub connection
  bootstrapping: boolean;
  authRequired: boolean;
  githubConnected: boolean;
  githubLogin: string | null;
  oauthConfigured: boolean;
  connectUrl: string | null;
  globalError: string | null;
  dismissGlobalError: () => void;
  disconnectGitHub: () => Promise<void>;

  // GitHub accounts
  githubAccounts: GitHubAccountSummary[];
  accountActionPending: string | null;
  switchGithubAccount: (connectionId: string, options?: { keepChat?: boolean }) => Promise<boolean>;
  removeGithubAccount: (connectionId: string) => Promise<void>;
  addGithubAccount: () => void;
  inactiveChat: InactiveChat | null;
  switchToInactiveChatAccount: () => Promise<void>;
  dismissInactiveChat: () => void;

  // Repositories
  repositories: Repository[];
  activeRepo: Repository | null;
  activeBranch: string;
  branches: string[];
  branchesLoading: boolean;
  repoLoading: boolean;
  setActiveRepoById: (id: string) => void;
  setActiveBranch: (branch: string) => void;
  isSyncing: boolean;
  syncProgress: SyncProgress | null;
  syncActiveRepo: (options?: { full?: boolean }) => Promise<void>;
  addDemoRepository: () => Promise<void>;
  addingDemo: boolean;

  // Connecting another repository
  addRepositoryDialogOpen: boolean;
  setAddRepositoryDialogOpen: (open: boolean) => void;
  availableRepositories: GitHubRepositoryOption[];
  availableRepositoriesLoading: boolean;
  availableRepositoriesError: string | null;
  loadAvailableRepositories: () => Promise<void>;
  addRepository: (option: GitHubRepositoryOption) => Promise<void>;
  addingRepositoryId: number | null;

  // Whether a question can be asked, and why not
  canAsk: boolean;
  blockedReason: string | null;

  // Chats
  chats: Chat[];
  chatsLoading: boolean;
  activeChatId: string | null;
  activeChat: Chat | null;
  filteredChats: Chat[];
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  selectChat: (id: string | null) => void;
  createNewChat: () => void;
  deleteChat: (id: string) => void;
  clearAllChats: () => void;
  sendMessage: (content: string, path?: string) => Promise<void>;
  stopStreaming: () => void;
  isThinking: boolean;
  thinkingDetail: string | null;
  loadingChatId: string | null;

  // File viewer
  fileViewerFile: FileDetail | null;
  fileViewerPath: string | null;
  fileViewerReference: FileReference | null;
  fileViewerLoading: boolean;
  fileViewerError: string | null;
  fileViewerGithubUrl: string | null;
  openFileViewer: (path: string, reference?: FileReference) => void;
  closeFileViewer: () => void;

  // Layout & UI
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  toggleSidebar: () => void;
  mobileSidebarOpen: boolean;
  setMobileSidebarOpen: (open: boolean) => void;
  explorerOpen: boolean;
  setExplorerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  toggleExplorer: () => void;
  mobileExplorerOpen: boolean;
  setMobileExplorerOpen: (open: boolean) => void;

  // Dialogs
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  githubDialogOpen: boolean;
  setGithubDialogOpen: (open: boolean) => void;

  // Theme
  theme: "light" | "dark";
  toggleTheme: () => void;
  setTheme: (theme: "light" | "dark") => void;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : fallback;
}

function isAuthError(cause: unknown): boolean {
  return (
    cause instanceof ApiError &&
    (cause.status === 401 ||
      cause.code === "UNAUTHORIZED" ||
      cause.code === "GITHUB_PERMISSION_DENIED")
  );
}

function readStoredRepoId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ACTIVE_REPO_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredRepoId(id: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACTIVE_REPO_STORAGE_KEY, id);
  } catch {
    /* storage is optional */
  }
}

function mergeRepositorySummary(summary: RepositorySummary, previous: Repository): Repository {
  const base = toRepository(summary);
  return {
    ...base,
    language: previous.language,
    languages: previous.languages,
    fileTree: previous.fileTree,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const routeChatId = useMemo(() => {
    const match = /^\/app\/chat\/([^/]+)\/?$/.exec(pathname);
    if (!match?.[1]) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }, [pathname]);

  // ---- connection -------------------------------------------------------
  const [githubStatus, setGitHubStatus] = useState<GitHubStatus | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // ---- repositories -----------------------------------------------------
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);
  const [activeBranch, setActiveBranchState] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [repoLoading, setRepoLoading] = useState(false);
  // Progress per repository, not one global flag: several repositories can be
  // queued and processed independently, and adding one must never be dropped
  // because another is already indexing.
  const [syncProgressByRepo, setSyncProgressByRepo] = useState<Record<string, SyncProgress>>({});
  const [addingDemo, setAddingDemo] = useState(false);
  const [addRepositoryDialogOpen, setAddRepositoryDialogOpen] = useState(false);
  const [availableRepositories, setAvailableRepositories] = useState<GitHubRepositoryOption[]>([]);
  const [availableRepositoriesLoading, setAvailableRepositoriesLoading] = useState(false);
  const [availableRepositoriesError, setAvailableRepositoriesError] = useState<string | null>(null);
  const [addingRepositoryId, setAddingRepositoryId] = useState<number | null>(null);

  // ---- chats ------------------------------------------------------------
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsLoading, setChatsLoading] = useState(true);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const [isThinking, setIsThinking] = useState(false);
  const [thinkingDetail, setThinkingDetail] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [inactiveChat, setInactiveChat] = useState<InactiveChat | null>(null);
  const [chatReloadToken, setChatReloadToken] = useState(0);

  // ---- GitHub accounts ---------------------------------------------------
  const [accountActionPending, setAccountActionPending] = useState<string | null>(null);

  // ---- file viewer ------------------------------------------------------
  const [fileViewerPath, setFileViewerPath] = useState<string | null>(null);
  const [fileViewerReference, setFileViewerReference] = useState<FileReference | null>(null);
  const [fileViewerFile, setFileViewerFile] = useState<FileDetail | null>(null);
  const [fileViewerLoading, setFileViewerLoading] = useState(false);
  const [fileViewerError, setFileViewerError] = useState<string | null>(null);

  // ---- UI ---------------------------------------------------------------
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [mobileExplorerOpen, setMobileExplorerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [githubDialogOpen, setGithubDialogOpen] = useState(false);

  // ---- refs -------------------------------------------------------------
  const mountedRef = useRef(true);
  const routeChatIdRef = useRef<string | null>(routeChatId);
  const activeRepoIdRef = useRef<string | null>(activeRepoId);
  const loadedChatIdsRef = useRef<Set<string>>(new Set());
  const resumedRepoIdsRef = useRef<Set<string>>(new Set());
  const syncingRepoIdsRef = useRef<Set<string>>(new Set());
  const streamAbortRef = useRef<AbortController | null>(null);
  const streamChatIdRef = useRef<string | null>(null);
  const fileAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    routeChatIdRef.current = routeChatId;
  }, [routeChatId]);

  useEffect(() => {
    activeRepoIdRef.current = activeRepoId;
  }, [activeRepoId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      streamAbortRef.current?.abort();
      fileAbortRef.current?.abort();
    };
  }, []);

  const markDisconnected = useCallback((message?: string) => {
    setGitHubStatus((previous) => ({
      connected: false,
      login: null,
      oauth_configured: previous?.oauth_configured ?? false,
      connect_url: previous?.connect_url ?? null,
      accounts: [],
    }));
    if (message) setGlobalError(message);
  }, []);

  /**
   * Drops everything scoped to the current account.
   *
   * Repositories and conversations belong to the account active when they were
   * created, so none of them may survive a switch: keeping the previous list
   * would show rows the next request will 404 on.
   */
  const resetWorkspaceData = useCallback(() => {
    streamAbortRef.current?.abort();
    setRepositories([]);
    setChats([]);
    setBranches([]);
    setActiveRepoId(null);
    setActiveBranchState("");
    setFileViewerPath(null);
    setFileViewerReference(null);
    setFileViewerFile(null);
    setFileViewerError(null);
    setInactiveChat(null);
    setAvailableRepositories([]);
    setAvailableRepositoriesError(null);
    setAvailableRepositoriesLoading(false);
    setSyncProgressByRepo({});
    loadedChatIdsRef.current.clear();
    resumedRepoIdsRef.current.clear();
  }, []);

  // -----------------------------------------------------------------------
  // Repository hydration
  // -----------------------------------------------------------------------
  const hydrateRepository = useCallback(
    async (repositoryId: string): Promise<Repository | null> => {
      setRepoLoading(true);
      try {
        const [summary, stats, tree] = await Promise.all([
          api.repositories.get(repositoryId),
          api.repositories.stats(repositoryId).catch(() => null),
          api.repositories.tree(repositoryId).catch(() => null),
        ]);
        if (!mountedRef.current) return null;
        const mapped = toRepository(summary, {
          stats,
          tree: tree?.root ?? null,
        });
        setRepositories((previous) =>
          previous.map((repo) => (repo.id === repositoryId ? mapped : repo)),
        );
        return mapped;
      } catch (cause) {
        if (!mountedRef.current) return null;
        if (isAuthError(cause)) {
          markDisconnected();
        } else {
          setGlobalError(messageOf(cause, "Could not load the repository."));
        }
        return null;
      } finally {
        if (mountedRef.current) setRepoLoading(false);
      }
    },
    [markDisconnected],
  );

  // -----------------------------------------------------------------------
  // Chats
  // -----------------------------------------------------------------------
  const applyChatSummaries = useCallback((items: ChatSummary[]) => {
    setChats((previous) => {
      const existing = new Map(previous.map((chat) => [chat.id, chat]));
      return items.map((summary) => {
        const next = toChatSummary(summary);
        const loaded = existing.get(summary.id);
        if (!loaded) return next;
        // Keep whatever conversation is on screen; the list endpoint only
        // carries counts, and replacing a rendered chat with an empty one
        // would blink the workspace.
        return {
          ...next,
          messages: loaded.messages,
          connectionId: loaded.connectionId,
          connectionLogin: loaded.connectionLogin,
        };
      });
    });
  }, []);

  const refreshChats = useCallback(async () => {
    try {
      const page = await api.chats.list();
      if (mountedRef.current) applyChatSummaries(page.items);
    } catch {
      // A background refresh is best-effort; the current list stays usable.
    }
  }, [applyChatSummaries]);

  // -----------------------------------------------------------------------
  // Indexing
  // -----------------------------------------------------------------------
  const startSync = useCallback(
    async (repositoryId: string, branch: string | undefined, full = false) => {
      // One poll loop per repository: repositories are indexed independently by
      // the worker, so a second one must be enqueued rather than dropped while
      // the first is still running.
      if (syncingRepoIdsRef.current.has(repositoryId)) return;
      syncingRepoIdsRef.current.add(repositoryId);

      const report = (progress: SyncProgress) => {
        if (!mountedRef.current) return;
        setSyncProgressByRepo((previous) => ({ ...previous, [repositoryId]: progress }));
      };

      report({
        repositoryId,
        step: "Queued",
        percent: 0,
        filesProcessed: 0,
        filesDiscovered: 0,
      });

      try {
        let job = await api.indexing.sync(repositoryId, branch || undefined, full);
        const deadline = Date.now() + JOB_TIMEOUT_MS;

        for (;;) {
          if (!mountedRef.current) return;
          report({
            repositoryId,
            step: humanizeIndexStep(job.step),
            percent: job.progress_percent,
            filesProcessed: job.files_processed,
            filesDiscovered: job.files_discovered,
          });

          if (job.status === "succeeded") break;
          if (job.status === "failed" || job.status === "cancelled") {
            throw new Error(
              job.error_summary ??
                (job.status === "cancelled" ? "Indexing was cancelled." : "Indexing failed."),
            );
          }
          if (Date.now() > deadline) {
            throw new Error("Indexing took too long. Try again.");
          }

          await delay(JOB_POLL_MS);
          if (!mountedRef.current) return;
          job = await api.indexing.job(repositoryId, job.id);
        }

        const refreshed = await hydrateRepository(repositoryId);
        if (!mountedRef.current) return;
        if (refreshed && activeRepoIdRef.current === repositoryId) {
          setActiveBranchState(refreshed.selectedBranch ?? refreshed.defaultBranch);
        }
        toast.success("Repository indexed", {
          description: refreshed
            ? `${refreshed.fileCount.toLocaleString()} files are searchable.`
            : "The index is ready.",
        });
      } catch (cause) {
        if (mountedRef.current) {
          if (isAuthError(cause)) markDisconnected();
          else toast.error(messageOf(cause, "Indexing failed."));
        }
        void hydrateRepository(repositoryId);
      } finally {
        syncingRepoIdsRef.current.delete(repositoryId);
        if (mountedRef.current) {
          setSyncProgressByRepo((previous) => {
            if (!(repositoryId in previous)) return previous;
            const next = { ...previous };
            delete next[repositoryId];
            return next;
          });
        }
      }
    },
    [hydrateRepository, markDisconnected],
  );

  // -----------------------------------------------------------------------
  // Bootstrap
  // -----------------------------------------------------------------------
  const bootstrap = useCallback(
    async (signal: AbortSignal, options: { seedDemo?: boolean } = {}) => {
      setBootstrapping(true);
      setChatsLoading(true);
      try {
        let status: GitHubStatus;
        try {
          status = await api.github.status(signal);
        } catch (cause) {
          if (!signal.aborted && mountedRef.current) {
            setGlobalError(
              messageOf(cause, "Could not reach the server. Check your connection and reload."),
            );
          }
          return;
        }
        if (signal.aborted || !mountedRef.current) return;
        setGitHubStatus(status);

        if (!status.connected) {
          setRepositories([]);
          setChats([]);
          setBranches([]);
          setActiveRepoId(null);
          return;
        }

        const [reposResult, chatsResult] = await Promise.allSettled([
          api.repositories.list(signal),
          api.chats.list(signal),
        ]);
        if (signal.aborted || !mountedRef.current) return;

        let summaries: RepositorySummary[] = [];
        let listFailed = false;
        if (reposResult.status === "fulfilled") {
          summaries = reposResult.value.items;
        } else if (isAuthError(reposResult.reason)) {
          markDisconnected();
          return;
        } else {
          listFailed = true;
          setGlobalError(messageOf(reposResult.reason, "Could not load your repositories."));
        }

        let chatSummaries: ChatSummary[] = [];
        if (chatsResult.status === "fulfilled") {
          chatSummaries = chatsResult.value.items;
        } else if (isAuthError(chatsResult.reason)) {
          markDisconnected();
          return;
        }
        applyChatSummaries(chatSummaries);

        let demoAdded: RepositorySummary | null = null;
        if (!listFailed && summaries.length === 0 && options.seedDemo !== false) {
          try {
            setAddingDemo(true);
            const demo = await api.repositories.addDemo(signal);
            if (signal.aborted || !mountedRef.current) return;
            summaries = [demo];
            demoAdded = demo;
          } catch (cause) {
            if (!signal.aborted && mountedRef.current && isAuthError(cause)) {
              markDisconnected();
              return;
            }
            // No demo repository is configured on this server. The empty
            // workspace offers "Add repository" instead.
          } finally {
            if (mountedRef.current) setAddingDemo(false);
          }
        }

        if (!mountedRef.current) return;
        setRepositories(summaries.map((summary) => toRepository(summary)));

        const requestedChat = routeChatIdRef.current
          ? chatSummaries.find((chat) => chat.id === routeChatIdRef.current)
          : undefined;
        const storedId = readStoredRepoId();
        const chosen =
          (requestedChat?.repository_id
            ? summaries.find((repo) => repo.id === requestedChat.repository_id)
            : undefined) ??
          (storedId ? summaries.find((repo) => repo.id === storedId) : undefined) ??
          summaries[0] ??
          null;

        if (chosen) {
          setActiveRepoId(chosen.id);
          setActiveBranchState(
            requestedChat?.branch ?? chosen.selected_branch ?? chosen.default_branch,
          );
          writeStoredRepoId(chosen.id);
        } else {
          setActiveRepoId(null);
        }

        if (demoAdded && !(demoAdded.status === "ready" && demoAdded.indexed_commit_sha)) {
          // A registered but unindexed repository answers nothing, so the demo
          // has to finish the job rather than leave a dead composer.
          void startSync(demoAdded.id, demoAdded.selected_branch ?? demoAdded.default_branch);
        }
      } finally {
        if (mountedRef.current) {
          setBootstrapping(false);
          setChatsLoading(false);
          setAddingDemo(false);
        }
      }
    },
    [applyChatSummaries, markDisconnected, startSync],
  );

  useEffect(() => {
    const controller = new AbortController();
    void bootstrap(controller.signal);
    return () => controller.abort();
  }, [bootstrap]);

  // ---- active repository hydration --------------------------------------
  useEffect(() => {
    if (!activeRepoId || !githubStatus?.connected) return;
    void hydrateRepository(activeRepoId);
  }, [activeRepoId, githubStatus?.connected, hydrateRepository]);

  // ---- branches ----------------------------------------------------------
  useEffect(() => {
    if (!activeRepoId || !githubStatus?.connected) {
      setBranches([]);
      return;
    }
    let cancelled = false;
    setBranchesLoading(true);
    void api.repositories
      .branches(activeRepoId)
      .then((value) => {
        if (!cancelled) setBranches(value.branches);
      })
      .catch(() => {
        if (!cancelled) setBranches([]);
      })
      .finally(() => {
        if (!cancelled) setBranchesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRepoId, githubStatus?.connected]);

  // ---- chat detail -------------------------------------------------------
  useEffect(() => {
    if (!routeChatId || !githubStatus?.connected) {
      setInactiveChat(null);
      return;
    }
    if (loadedChatIdsRef.current.has(routeChatId)) return;

    const controller = new AbortController();
    setLoadingChatId(routeChatId);
    void api.chats
      .get(routeChatId, controller.signal)
      .then((detail) => {
        if (controller.signal.aborted || !mountedRef.current) return;
        // The conversation exists but belongs to another account. Offer the
        // switch instead of a 404: the data is one click away, not gone.
        if (!detail.account_active) {
          setInactiveChat({
            id: detail.id,
            title: detail.title,
            connectionId: detail.connection_id,
            connectionLogin: detail.connection_login,
          });
          return;
        }
        setInactiveChat(null);
        // A stream in flight owns the message list; a stale detail response
        // must not replace messages the user is watching arrive.
        if (streamChatIdRef.current === detail.id) return;
        setChats((previous) => {
          const existing = previous.find((chat) => chat.id === detail.id);
          const chat = toChatDetail(detail, existing);
          if (existing) {
            return previous.map((item) => (item.id === chat.id ? chat : item));
          }
          return [chat, ...previous];
        });
        loadedChatIdsRef.current.add(detail.id);
      })
      .catch((cause) => {
        if (controller.signal.aborted || !mountedRef.current) return;
        if (isAuthError(cause)) {
          markDisconnected();
          return;
        }
        if (cause instanceof ApiError && cause.code === "CHAT_NOT_FOUND") {
          toast.error("That conversation no longer exists.");
          void navigate({ to: "/app", replace: true });
        } else {
          setGlobalError(messageOf(cause, "Could not open that conversation."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && mountedRef.current) {
          setLoadingChatId((current) => (current === routeChatId ? null : current));
        }
      });

    return () => controller.abort();
  }, [routeChatId, githubStatus?.connected, chatReloadToken, navigate, markDisconnected]);

  // ---- derived repository values ----------------------------------------
  const activeRepo = useMemo(
    () => repositories.find((repo) => repo.id === activeRepoId) ?? null,
    [repositories, activeRepoId],
  );
  // Sync state is per repository; the UI only ever shows the active one's.
  const syncProgress = activeRepo ? (syncProgressByRepo[activeRepo.id] ?? null) : null;
  const isSyncing = syncProgress !== null;
  const activeChat = useMemo(
    () => (routeChatId ? (chats.find((chat) => chat.id === routeChatId) ?? null) : null),
    [routeChatId, chats],
  );

  const activeChatRepoId = activeChat?.repositoryId ?? null;
  const activeChatBranch = activeChat?.branch ?? null;
  const chatRepositoryMissing =
    Boolean(activeChatRepoId) && !repositories.some((repo) => repo.id === activeChatRepoId);

  // A chat is bound to the repository and branch it was created against.
  useEffect(() => {
    if (!activeChatRepoId) return;
    if (!repositories.some((repo) => repo.id === activeChatRepoId)) return;
    setActiveRepoId((current) => (current === activeChatRepoId ? current : activeChatRepoId));
  }, [activeChatRepoId, repositories]);

  useEffect(() => {
    if (activeChatBranch) setActiveBranchState(activeChatBranch);
  }, [activeChatBranch]);

  const repositoryId = activeRepo?.id ?? null;
  const repositorySelectedBranch = activeRepo?.selectedBranch ?? null;
  const repositoryDefaultBranch = activeRepo?.defaultBranch ?? null;
  const repositoryStatus = activeRepo?.status ?? null;

  // A repository always has a branch selected, even while the GitHub list is
  // still loading or unavailable.
  useEffect(() => {
    if (!repositoryId) return;
    const indexed = repositorySelectedBranch ?? repositoryDefaultBranch ?? "";
    setActiveBranchState((current) => current || indexed);
  }, [repositoryId, repositorySelectedBranch, repositoryDefaultBranch]);

  // Resume an index job that was already running when the page loaded. The
  // enqueue endpoint is idempotent, so this attaches to the existing job.
  useEffect(() => {
    if (!githubStatus?.connected || !repositoryId || !repositoryStatus) return;
    if (repositoryStatus !== "queued" && repositoryStatus !== "indexing") return;
    if (
      syncingRepoIdsRef.current.has(repositoryId) ||
      resumedRepoIdsRef.current.has(repositoryId)
    ) {
      return;
    }
    resumedRepoIdsRef.current.add(repositoryId);
    void startSync(repositoryId, repositorySelectedBranch ?? repositoryDefaultBranch ?? "");
  }, [
    githubStatus?.connected,
    repositoryId,
    repositoryStatus,
    repositorySelectedBranch,
    repositoryDefaultBranch,
    startSync,
  ]);

  // Leaving a conversation while its answer streams cancels that answer; the
  // server records it as interrupted rather than leaving an orphaned request.
  useEffect(() => {
    if (!streamChatIdRef.current) return;
    if (streamChatIdRef.current === routeChatId) return;
    streamAbortRef.current?.abort();
  }, [routeChatId]);

  // -----------------------------------------------------------------------
  // Capability
  // -----------------------------------------------------------------------
  const blockedReason = useMemo(() => {
    if (isThinking) return null;
    if (!githubStatus) return "Could not reach the server. Reload to try again.";
    if (!githubStatus.connected) return "Connect GitHub to ask questions.";
    if (!activeRepo) return "Connect a repository to ask questions.";
    if (loadingChatId) return "Loading this conversation…";
    if (chatRepositoryMissing) {
      return "The repository for this conversation is no longer registered.";
    }
    if (isSyncing && syncProgress?.repositoryId === activeRepo.id) {
      return "Indexing this repository — you can ask as soon as it finishes.";
    }
    if (activeRepo.status === "failed") {
      return activeRepo.statusMessage
        ? `Indexing failed: ${activeRepo.statusMessage}`
        : "Indexing failed. Try indexing again.";
    }
    if (activeRepo.status === "stale") {
      return "This repository changed since it was indexed. Re-index it to ask about the latest code.";
    }
    if (activeRepo.status === "queued" || activeRepo.status === "indexing") {
      return "Indexing this repository — you can ask as soon as it finishes.";
    }
    if (!activeRepo.indexedCommitSha || activeRepo.status === "not_indexed") {
      return "This repository is not indexed yet. Index it to ask questions.";
    }
    if (!activeBranch) return "Choose a branch.";
    const indexedBranch = activeRepo.selectedBranch ?? activeRepo.defaultBranch;
    if (activeBranch !== indexedBranch) {
      return `Branch "${activeBranch}" is not indexed. Index it to ask questions.`;
    }
    return null;
  }, [
    isThinking,
    githubStatus,
    activeRepo,
    loadingChatId,
    chatRepositoryMissing,
    isSyncing,
    syncProgress,
    activeBranch,
  ]);

  const canAsk = !isThinking && blockedReason === null;

  // -----------------------------------------------------------------------
  // Actions
  // -----------------------------------------------------------------------
  const setActiveRepoById = useCallback(
    (id: string) => {
      const found = repositories.find((repo) => repo.id === id);
      if (!found) return;
      if (id === activeRepoIdRef.current) return;
      streamAbortRef.current?.abort();
      setActiveRepoId(found.id);
      setActiveBranchState(found.selectedBranch ?? found.defaultBranch);
      writeStoredRepoId(found.id);
      if (routeChatIdRef.current) void navigate({ to: "/app" });
      toast.info(`Switched to ${found.fullName}`);
    },
    [repositories, navigate],
  );

  const setActiveBranch = useCallback(
    (branch: string) => {
      if (!branch || branch === activeBranch) return;
      streamAbortRef.current?.abort();
      setActiveBranchState(branch);
      // An existing chat is pinned to its own branch; asking from a different
      // branch has to start a new conversation.
      if (routeChatIdRef.current) void navigate({ to: "/app" });
    },
    [activeBranch, navigate],
  );

  const syncActiveRepo = useCallback(
    async (options?: { full?: boolean }) => {
      if (!activeRepo) {
        toast.error("Select a repository first.");
        return;
      }
      if (syncingRepoIdsRef.current.has(activeRepo.id)) {
        toast.info("This repository is already being indexed.");
        return;
      }
      await startSync(
        activeRepo.id,
        activeBranch || activeRepo.selectedBranch || activeRepo.defaultBranch,
        options?.full ?? false,
      );
    },
    [activeRepo, activeBranch, startSync],
  );

  const addDemoRepository = useCallback(async () => {
    if (addingDemo) return;
    setAddingDemo(true);
    try {
      const summary = await api.repositories.addDemo();
      if (!mountedRef.current) return;
      setRepositories((previous) => {
        if (previous.some((repo) => repo.id === summary.id)) {
          return previous.map((repo) =>
            repo.id === summary.id ? mergeRepositorySummary(summary, repo) : repo,
          );
        }
        return [toRepository(summary), ...previous];
      });
      setActiveRepoId(summary.id);
      setActiveBranchState(summary.selected_branch ?? summary.default_branch);
      writeStoredRepoId(summary.id);
      if (routeChatIdRef.current) void navigate({ to: "/app" });
      toast.success(`Added ${summary.full_name}`);
      if (!(summary.status === "ready" && summary.indexed_commit_sha)) {
        void startSync(summary.id, summary.selected_branch ?? summary.default_branch);
      }
    } catch (cause) {
      if (!mountedRef.current) return;
      if (isAuthError(cause)) {
        markDisconnected();
        setGithubDialogOpen(true);
      } else {
        toast.error(messageOf(cause, "Could not add the demo repository."));
      }
    } finally {
      if (mountedRef.current) setAddingDemo(false);
    }
  }, [addingDemo, navigate, startSync, markDisconnected]);

  const loadAvailableRepositories = useCallback(async () => {
    setAvailableRepositoriesLoading(true);
    setAvailableRepositoriesError(null);
    try {
      const page = await api.github.list(1);
      if (!mountedRef.current) return;
      setAvailableRepositories(page.items);
    } catch (cause) {
      if (!mountedRef.current) return;
      if (isAuthError(cause)) {
        markDisconnected();
      } else {
        setAvailableRepositoriesError(
          messageOf(cause, "Could not load the repositories on your GitHub account."),
        );
      }
    } finally {
      if (mountedRef.current) setAvailableRepositoriesLoading(false);
    }
  }, [markDisconnected]);

  const addRepository = useCallback(
    async (option: GitHubRepositoryOption) => {
      setAddingRepositoryId(option.id);
      setAvailableRepositoriesError(null);
      try {
        const summary = await api.repositories.add({ githubRepoId: option.id });
        if (!mountedRef.current) return;
        setRepositories((previous) => {
          if (previous.some((repo) => repo.id === summary.id)) {
            return previous.map((repo) =>
              repo.id === summary.id ? mergeRepositorySummary(summary, repo) : repo,
            );
          }
          return [toRepository(summary), ...previous];
        });
        setActiveRepoId(summary.id);
        setActiveBranchState(summary.selected_branch ?? summary.default_branch);
        writeStoredRepoId(summary.id);
        setAddRepositoryDialogOpen(false);
        if (routeChatIdRef.current) void navigate({ to: "/app" });
        toast.success(`${summary.full_name} connected`);
        if (!(summary.status === "ready" && summary.indexed_commit_sha)) {
          void startSync(summary.id, summary.selected_branch ?? summary.default_branch);
        }
      } catch (cause) {
        if (!mountedRef.current) return;
        if (isAuthError(cause)) {
          markDisconnected();
        } else {
          setAvailableRepositoriesError(messageOf(cause, "Could not connect that repository."));
        }
      } finally {
        if (mountedRef.current) setAddingRepositoryId(null);
      }
    },
    [navigate, startSync, markDisconnected],
  );

  const disconnectGitHub = useCallback(async () => {
    streamAbortRef.current?.abort();
    try {
      const result = await api.github.disconnect();
      if (!mountedRef.current) return;
      resetWorkspaceData();
      if (routeChatIdRef.current) void navigate({ to: "/app", replace: true });
      if (result.connected) {
        // Another account is still connected and has become active.
        await bootstrap(new AbortController().signal, { seedDemo: false });
        if (!mountedRef.current) return;
        toast.success(
          result.login ? `Disconnected. Now using @${result.login}.` : "Account disconnected.",
        );
        return;
      }
      markDisconnected();
      setSettingsOpen(false);
      toast.success("GitHub disconnected");
    } catch (cause) {
      if (mountedRef.current) toast.error(messageOf(cause, "Could not disconnect GitHub."));
    }
  }, [bootstrap, markDisconnected, navigate, resetWorkspaceData]);

  /**
   * Makes another connected account active.
   *
   * Every repository and conversation is scoped to the account that created
   * it, so the workspace is cleared and rebuilt from the new account rather
   * than filtered client-side.
   */
  const switchGithubAccount = useCallback(
    async (connectionId: string, options: { keepChat?: boolean } = {}): Promise<boolean> => {
      if (accountActionPending) return false;
      setAccountActionPending(connectionId);
      const controller = new AbortController();
      try {
        await api.github.activate(connectionId, controller.signal);
        if (!mountedRef.current) return false;
        resetWorkspaceData();
        // In the settings flow the open conversation belonged to the previous
        // account; the banner flow passes `keepChat` and reloads it instead.
        if (!options.keepChat && routeChatIdRef.current) {
          void navigate({ to: "/app" });
        }
        await bootstrap(controller.signal, { seedDemo: false });
        if (!mountedRef.current) return false;
        toast.success("Switched GitHub account");
        return true;
      } catch (cause) {
        if (mountedRef.current) {
          toast.error(messageOf(cause, "Could not switch GitHub account."));
        }
        return false;
      } finally {
        if (mountedRef.current) setAccountActionPending(null);
      }
    },
    [accountActionPending, bootstrap, navigate, resetWorkspaceData],
  );

  const removeGithubAccount = useCallback(
    async (connectionId: string) => {
      if (accountActionPending) return;
      const account = githubStatus?.accounts.find((item) => item.id === connectionId);
      const wasActive = account?.active ?? false;
      setAccountActionPending(connectionId);
      try {
        const result = await api.github.removeAccount(connectionId);
        if (!mountedRef.current) return;

        const reported = `Removed @${account?.login ?? "account"}.`;
        const detail =
          result.removed_repositories + result.removed_chats > 0
            ? `Deleted ${result.removed_repositories} ${
                result.removed_repositories === 1 ? "repository" : "repositories"
              } and ${result.removed_chats} ${
                result.removed_chats === 1 ? "conversation" : "conversations"
              }.`
            : undefined;

        if (!wasActive) {
          // The active account is untouched, so only the account list changes.
          setGitHubStatus((previous) =>
            previous
              ? {
                  ...previous,
                  accounts: result.accounts,
                  login: result.active_login,
                  connected: result.connected,
                }
              : previous,
          );
        } else {
          resetWorkspaceData();
          if (routeChatIdRef.current) void navigate({ to: "/app", replace: true });
          if (result.connected) {
            await bootstrap(new AbortController().signal, { seedDemo: false });
            if (!mountedRef.current) return;
          } else {
            markDisconnected();
            setSettingsOpen(false);
          }
        }

        toast.success(reported, detail ? { description: detail } : undefined);
      } catch (cause) {
        if (mountedRef.current) {
          toast.error(messageOf(cause, "Could not remove that GitHub account."));
        }
      } finally {
        if (mountedRef.current) setAccountActionPending(null);
      }
    },
    [accountActionPending, bootstrap, githubStatus, markDisconnected, navigate, resetWorkspaceData],
  );

  const addGithubAccount = useCallback(() => {
    window.location.assign(`${api.github.addAccountUrl()}?returnTo=%2Fapp`);
  }, []);

  const switchToInactiveChatAccount = useCallback(async () => {
    const pending = inactiveChat;
    if (!pending?.connectionId) return;
    const switched = await switchGithubAccount(pending.connectionId, { keepChat: true });
    if (!switched) return;
    // The conversation is now reachable; force the route effect to load it.
    loadedChatIdsRef.current.delete(pending.id);
    setInactiveChat(null);
    setChatReloadToken((token) => token + 1);
  }, [inactiveChat, switchGithubAccount]);

  const dismissInactiveChat = useCallback(() => {
    setInactiveChat(null);
    void navigate({ to: "/app" });
  }, [navigate]);

  const selectChat = useCallback(
    (id: string | null) => {
      setMobileSidebarOpen(false);
      setMobileExplorerOpen(false);
      if (id === routeChatIdRef.current) return;
      streamAbortRef.current?.abort();
      if (id) void navigate({ to: "/app/chat/$chatId", params: { chatId: id } });
      else void navigate({ to: "/app" });
    },
    [navigate],
  );

  const createNewChat = useCallback(() => {
    streamAbortRef.current?.abort();
    setMobileSidebarOpen(false);
    setMobileExplorerOpen(false);
    if (routeChatIdRef.current) void navigate({ to: "/app" });
  }, [navigate]);

  const deleteChat = useCallback(
    async (id: string) => {
      try {
        if (streamChatIdRef.current === id) streamAbortRef.current?.abort();
        await api.chats.remove(id);
        if (!mountedRef.current) return;
        loadedChatIdsRef.current.delete(id);
        setChats((previous) => previous.filter((chat) => chat.id !== id));
        if (routeChatIdRef.current === id) void navigate({ to: "/app", replace: true });
        toast.success("Conversation removed");
      } catch (cause) {
        if (mountedRef.current) {
          toast.error(messageOf(cause, "Could not delete that conversation."));
        }
      }
    },
    [navigate],
  );

  const clearAllChats = useCallback(async () => {
    streamAbortRef.current?.abort();
    let failures = 0;
    let removed = 0;
    try {
      // Delete in pages instead of trusting the rendered (paginated) list.
      for (let page = 0; page < 20; page += 1) {
        const listing = await api.request<Paginated<ChatSummary>>(
          "/api/v1/chats?limit=100&offset=0",
        );
        if (listing.items.length === 0) break;
        const results = await Promise.allSettled(
          listing.items.map((chat) => api.chats.remove(chat.id)),
        );
        const pageFailures = results.filter((result) => result.status === "rejected").length;
        failures += pageFailures;
        removed += results.length - pageFailures;
        if (pageFailures === listing.items.length || listing.items.length < 100) break;
      }
      await refreshChats();
      loadedChatIdsRef.current.clear();
      if (routeChatIdRef.current) void navigate({ to: "/app", replace: true });
      if (failures > 0) {
        toast.error(
          failures === 1
            ? "One conversation could not be removed."
            : `${failures} conversations could not be removed.`,
        );
      } else if (removed > 0) {
        toast.success("Conversation history cleared");
      } else {
        toast.info("There was no conversation history to clear.");
      }
    } catch (cause) {
      toast.error(messageOf(cause, "Could not clear the conversation history."));
    }
  }, [refreshChats, navigate]);

  const stopStreaming = useCallback(() => {
    streamAbortRef.current?.abort();
  }, []);

  // -----------------------------------------------------------------------
  // Sending a question
  // -----------------------------------------------------------------------
  const sendMessage = useCallback(
    async (content: string, path?: string) => {
      const question = content.trim();
      if (!question || streamAbortRef.current) return;

      if (!githubStatus?.connected) {
        setGithubDialogOpen(true);
        return;
      }
      if (blockedReason) {
        toast.error(blockedReason);
        return;
      }

      const repo = activeRepo;
      if (!repo) {
        toast.error("Connect a repository first.");
        return;
      }

      const existing =
        routeChatId && activeChat?.repositoryId === repo.id
          ? chats.find((chat) => chat.id === routeChatId)
          : undefined;

      const pendingUserId = `pending-user-${Date.now()}`;
      const userMessage: ChatMessage = {
        id: pendingUserId,
        role: "user",
        content: question,
        timestamp: new Date().toISOString(),
        status: "complete",
      };

      let targetChatId = existing?.id ?? null;

      if (targetChatId) {
        const chatId = targetChatId;
        setChats((previous) =>
          previous.map((chat) =>
            chat.id === chatId
              ? {
                  ...chat,
                  title:
                    chat.title === DEFAULT_CHAT_TITLE || chat.messageCount === 0
                      ? titleFromQuestion(question)
                      : chat.title,
                  updatedAt: new Date().toISOString(),
                  messageCount: chat.messageCount + 1,
                  messages: [...chat.messages, userMessage],
                }
              : chat,
          ),
        );
      } else {
        try {
          const detail = await api.chats.create(repo.id, activeBranch);
          if (!mountedRef.current) return;
          const created = toChatDetail(detail);
          created.messages = [userMessage];
          created.messageCount = 1;
          created.title = titleFromQuestion(question);
          loadedChatIdsRef.current.add(created.id);
          targetChatId = created.id;
          setChats((previous) => [created, ...previous.filter((chat) => chat.id !== created.id)]);
          void navigate({
            to: "/app/chat/$chatId",
            params: { chatId: created.id },
            replace: true,
          });
        } catch (cause) {
          if (!mountedRef.current) return;
          if (isAuthError(cause)) {
            markDisconnected();
            setGithubDialogOpen(true);
          } else {
            toast.error(messageOf(cause, "Could not start the conversation."));
          }
          return;
        }
      }

      if (!targetChatId) return;
      const chatId = targetChatId;

      setMobileSidebarOpen(false);
      setMobileExplorerOpen(false);
      setGlobalError(null);
      setIsThinking(true);
      setThinkingDetail(existing ? "Preparing your answer" : "Starting a new conversation");

      const controller = new AbortController();
      streamAbortRef.current = controller;
      streamChatIdRef.current = chatId;

      let started = false;
      let assistantMessageId: string | undefined;

      const appendAssistant = (message: ChatMessage) => {
        setChats((previous) =>
          previous.map((chat) =>
            chat.id === chatId && !chat.messages.some((item) => item.id === message.id)
              ? { ...chat, messages: [...chat.messages, message] }
              : chat,
          ),
        );
      };

      const removePendingUser = () => {
        setChats((previous) =>
          previous.map((chat) =>
            chat.id === chatId
              ? {
                  ...chat,
                  messageCount: Math.max(0, chat.messageCount - 1),
                  messages: chat.messages.filter((message) => message.id !== pendingUserId),
                }
              : chat,
          ),
        );
      };

      try {
        await api.ask.stream(
          {
            chat_id: chatId,
            repository_id: repo.id,
            question,
            ...(path ? { path } : {}),
          },
          {
            onEvent: (event: AskStreamEvent) => {
              switch (event.type) {
                case "start": {
                  started = true;
                  assistantMessageId = event.assistant_message_id;
                  setChats((previous) =>
                    previous.map((chat) =>
                      chat.id === chatId
                        ? {
                            ...chat,
                            messages: chat.messages.map((message) =>
                              message.id === pendingUserId
                                ? { ...message, id: event.user_message_id }
                                : message,
                            ),
                          }
                        : chat,
                    ),
                  );
                  break;
                }
                case "status": {
                  setThinkingDetail(event.detail);
                  break;
                }
                case "delta": {
                  // Raw model JSON, not answer text. Progress only.
                  break;
                }
                case "final": {
                  const assistant = answerToChatMessage(event.answer, {
                    id: event.message_id,
                    timestamp: new Date().toISOString(),
                    evidence: event.evidence,
                  });
                  setChats((previous) =>
                    previous.map((chat) =>
                      chat.id === chatId
                        ? {
                            ...chat,
                            title:
                              chat.title === DEFAULT_CHAT_TITLE
                                ? titleFromQuestion(question)
                                : chat.title,
                            updatedAt: new Date().toISOString(),
                            messages: [
                              ...chat.messages.filter((message) => message.id !== assistant.id),
                              assistant,
                            ],
                          }
                        : chat,
                    ),
                  );
                  break;
                }
                case "error": {
                  if (!started) {
                    removePendingUser();
                    if (event.message) toast.error(event.message);
                    break;
                  }
                  appendAssistant({
                    id: assistantMessageId ?? `error-${Date.now()}`,
                    role: "assistant",
                    content: "",
                    timestamp: new Date().toISOString(),
                    status: event.code === "STREAM_INTERRUPTED" ? "interrupted" : "failed",
                    error: event.message,
                  });
                  break;
                }
                case "done": {
                  break;
                }
              }
            },
          },
          controller.signal,
        );
      } catch (cause) {
        const aborted = cause instanceof ApiError && cause.isAborted;
        if (!started) {
          removePendingUser();
          if (!aborted) toast.error(messageOf(cause, "The question could not be sent."));
          if (isAuthError(cause)) {
            markDisconnected();
            setGithubDialogOpen(true);
          }
        } else {
          appendAssistant({
            id: assistantMessageId ?? `interrupted-${Date.now()}`,
            role: "assistant",
            content: "",
            timestamp: new Date().toISOString(),
            status: aborted ? "interrupted" : "failed",
            error: aborted
              ? "This response was interrupted before it finished."
              : messageOf(cause, "The response could not be completed."),
          });
        }
      } finally {
        streamAbortRef.current = null;
        if (streamChatIdRef.current === chatId) streamChatIdRef.current = null;
        if (mountedRef.current) {
          setIsThinking(false);
          setThinkingDetail(null);
        }
        void refreshChats();
      }
    },
    [
      activeRepo,
      activeBranch,
      activeChat,
      chats,
      routeChatId,
      githubStatus?.connected,
      blockedReason,
      navigate,
      refreshChats,
      markDisconnected,
    ],
  );

  // -----------------------------------------------------------------------
  // File viewer
  // -----------------------------------------------------------------------
  const closeFileViewer = useCallback(() => {
    fileAbortRef.current?.abort();
    fileAbortRef.current = null;
    setFileViewerPath(null);
    setFileViewerReference(null);
    setFileViewerFile(null);
    setFileViewerError(null);
    setFileViewerLoading(false);
  }, []);

  const openFileViewer = useCallback(
    (path: string, reference?: FileReference) => {
      if (!activeRepo) {
        toast.error("Select a repository first.");
        return;
      }
      fileAbortRef.current?.abort();
      const controller = new AbortController();
      fileAbortRef.current = controller;

      const repositoryIdForFile = activeRepo.id;
      const owner = reference?.owner ?? activeRepo.owner;
      const repoName = reference?.repo ?? activeRepo.name;
      const ref = reference?.commitSha ?? activeRepo.indexedCommitSha ?? undefined;

      setFileViewerPath(path);
      setFileViewerReference(reference ?? null);
      setFileViewerFile(null);
      setFileViewerError(null);
      setFileViewerLoading(true);

      void api.repositories
        .file(repositoryIdForFile, path, ref, controller.signal)
        .then((content) => {
          if (controller.signal.aborted || !mountedRef.current) return;
          setFileViewerFile(
            toFileDetail(content, {
              owner,
              repo: repoName,
              startLine: reference?.startLine,
              endLine: reference?.endLine,
            }),
          );
        })
        .catch((cause) => {
          if (controller.signal.aborted || !mountedRef.current) return;
          if (isAuthError(cause)) {
            markDisconnected();
          } else {
            setFileViewerError(messageOf(cause, "Could not load this file."));
          }
        })
        .finally(() => {
          if (!controller.signal.aborted && mountedRef.current) setFileViewerLoading(false);
        });
    },
    [activeRepo, markDisconnected],
  );

  // A file belongs to the repository it was opened from.
  useEffect(() => {
    closeFileViewer();
  }, [activeRepoId, closeFileViewer]);

  const fileViewerGithubUrl = useMemo(() => {
    if (!fileViewerPath) return null;
    if (fileViewerFile?.githubUrl) return fileViewerFile.githubUrl;
    if (!fileViewerReference?.commitSha) return null;
    return fileGithubUrl(
      fileViewerReference.owner ?? activeRepo?.owner,
      fileViewerReference.repo ?? activeRepo?.name,
      fileViewerReference.commitSha,
      fileViewerPath,
      { startLine: fileViewerReference.startLine, endLine: fileViewerReference.endLine },
    );
  }, [fileViewerPath, fileViewerFile, fileViewerReference, activeRepo]);

  // -----------------------------------------------------------------------
  // Theme
  // -----------------------------------------------------------------------
  const [theme, setThemeState] = useState<"light" | "dark">("light");

  const applyTheme = useCallback((next: "light" | "dark") => {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle("dark", next === "dark");
  }, []);

  const setTheme = useCallback(
    (next: "light" | "dark") => {
      setThemeState(next);
      applyTheme(next);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, next);
        } catch {
          /* storage is optional */
        }
      }
    },
    [applyTheme],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === "light" || stored === "dark") {
        setThemeState(stored);
        applyTheme(stored);
      } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
        setThemeState("dark");
        applyTheme("dark");
      }
    } catch {
      /* storage is optional */
    }
  }, [applyTheme]);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [theme, setTheme]);

  // OAuth errors arrive as query parameters because the callback is a redirect
  // from GitHub, not a fetch the app controls.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const result = url.searchParams.get("github");
    if (!result) return;
    if (result === "error") {
      const message =
        url.searchParams.get("message") ?? "GitHub sign-in did not complete. Please try again.";
      setGlobalError(message);
      toast.error(message);
    } else if (result === "connected") {
      toast.success("GitHub connected");
    }
    url.searchParams.delete("github");
    url.searchParams.delete("reason");
    url.searchParams.delete("message");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  // -----------------------------------------------------------------------
  // UI actions
  // -----------------------------------------------------------------------
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((previous) => !previous);
  }, []);

  const toggleExplorer = useCallback(() => {
    setExplorerOpen((previous) => !previous);
  }, []);

  const dismissGlobalError = useCallback(() => setGlobalError(null), []);

  const filteredChats = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return chats;
    return chats.filter(
      (chat) =>
        chat.title.toLowerCase().includes(query) ||
        chat.messages.some((message) => message.content.toLowerCase().includes(query)),
    );
  }, [chats, searchQuery]);

  const connectUrl = githubStatus?.connect_url
    ? `${githubStatus.connect_url}${githubStatus.connect_url.includes("?") ? "&" : "?"}returnTo=%2Fapp`
    : null;

  const value = useMemo<AppStateContextValue>(
    () => ({
      bootstrapping,
      authRequired: !bootstrapping && githubStatus !== null && !githubStatus.connected,
      githubConnected: githubStatus?.connected ?? false,
      githubLogin: githubStatus?.login ?? null,
      oauthConfigured: githubStatus?.oauth_configured ?? false,
      connectUrl,
      globalError,
      dismissGlobalError,
      disconnectGitHub,

      githubAccounts: githubStatus?.accounts ?? [],
      accountActionPending,
      switchGithubAccount,
      removeGithubAccount,
      addGithubAccount,
      inactiveChat,
      switchToInactiveChatAccount,
      dismissInactiveChat,

      repositories,
      activeRepo,
      activeBranch,
      branches,
      branchesLoading,
      repoLoading,
      setActiveRepoById,
      setActiveBranch,
      isSyncing,
      syncProgress,
      syncActiveRepo,
      addDemoRepository,
      addingDemo,

      addRepositoryDialogOpen,
      setAddRepositoryDialogOpen,
      availableRepositories,
      availableRepositoriesLoading,
      availableRepositoriesError,
      loadAvailableRepositories,
      addRepository,
      addingRepositoryId,

      canAsk,
      blockedReason,

      chats,
      chatsLoading,
      activeChatId: routeChatId,
      activeChat,
      filteredChats,
      searchQuery,
      setSearchQuery,
      selectChat,
      createNewChat,
      deleteChat,
      clearAllChats,
      sendMessage,
      stopStreaming,
      isThinking,
      thinkingDetail,
      loadingChatId,

      fileViewerFile,
      fileViewerPath,
      fileViewerReference,
      fileViewerLoading,
      fileViewerError,
      fileViewerGithubUrl,
      openFileViewer,
      closeFileViewer,

      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      mobileSidebarOpen,
      setMobileSidebarOpen,
      explorerOpen,
      setExplorerOpen,
      toggleExplorer,
      mobileExplorerOpen,
      setMobileExplorerOpen,

      settingsOpen,
      setSettingsOpen,
      githubDialogOpen,
      setGithubDialogOpen,

      theme,
      toggleTheme,
      setTheme,
    }),
    [
      bootstrapping,
      githubStatus,
      connectUrl,
      globalError,
      dismissGlobalError,
      disconnectGitHub,
      accountActionPending,
      switchGithubAccount,
      removeGithubAccount,
      addGithubAccount,
      inactiveChat,
      switchToInactiveChatAccount,
      dismissInactiveChat,
      repositories,
      activeRepo,
      activeBranch,
      branches,
      branchesLoading,
      repoLoading,
      setActiveRepoById,
      setActiveBranch,
      isSyncing,
      syncProgress,
      syncActiveRepo,
      addDemoRepository,
      addingDemo,
      addRepositoryDialogOpen,
      availableRepositories,
      availableRepositoriesLoading,
      availableRepositoriesError,
      loadAvailableRepositories,
      addRepository,
      addingRepositoryId,
      canAsk,
      blockedReason,
      chats,
      chatsLoading,
      routeChatId,
      activeChat,
      filteredChats,
      searchQuery,
      selectChat,
      createNewChat,
      deleteChat,
      clearAllChats,
      sendMessage,
      stopStreaming,
      isThinking,
      thinkingDetail,
      loadingChatId,
      fileViewerFile,
      fileViewerPath,
      fileViewerReference,
      fileViewerLoading,
      fileViewerError,
      fileViewerGithubUrl,
      openFileViewer,
      closeFileViewer,
      sidebarCollapsed,
      toggleSidebar,
      mobileSidebarOpen,
      explorerOpen,
      toggleExplorer,
      mobileExplorerOpen,
      settingsOpen,
      githubDialogOpen,
      theme,
      toggleTheme,
      setTheme,
    ],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState() {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error("useAppState must be used within an AppStateProvider");
  }
  return ctx;
}
