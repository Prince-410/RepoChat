"use client";

/**
 * Chat workspace.
 *
 * Layout, styling and structure are the original Lovable design, kept
 * deliberately. What changed is everything behind it:
 *
 *  - repositories, branches and chat history come from the API
 *  - answers stream over SSE and are rendered from server-verified citations
 *  - the index statistics come from the database
 *  - "Stop" actually aborts the request and the server records the message as
 *    interrupted rather than saving a half answer as if it were finished
 *  - every failure path leaves the UI usable instead of spinning forever
 *
 * The previous version had a setTimeout that echoed a canned answer and a
 * "42 files indexed" literal. Both are gone.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Code2,
  Plus,
  Home,
  History,
  FolderGit2,
  Settings,
  MessageSquare,
  Lightbulb,
  Github,
  GitBranch,
  RefreshCw,
  Check,
  Loader2,
  AlertCircle,
  PanelLeft,
  PanelRight,
  Paperclip,
  SendHorizontal,
  BookOpen,
  User,
  Bot,
  Search,
  Trash2,
  Square,
} from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AnswerView } from "@/components/repo/Answer";
import { RepoPanel } from "@/components/repo/RepoPanel";
import { api, ApiError } from "@/lib/api/client";
import type {
  Answer,
  AskAction,
  AskStreamEvent,
  ChatSummary,
  EvidenceScore,
  GitHubStatus,
  RepositorySummary,
  StoredMessage,
} from "@/lib/api/types";
import { cn } from "@/lib/utils";

/**
 * One turn in the transcript.
 *
 * `text` is what renders while tokens are still arriving. It is replaced by the
 * verified answer on `final`, and the raw streamed JSON is never shown as a
 * finished result.
 */
type UiMessage =
  | { id: string; role: "user"; text: string; time: string }
  | {
      id: string;
      role: "assistant";
      text: string;
      time: string;
      streaming?: boolean | undefined;
      error?: string | undefined;
      answer?: Answer | undefined;
      evidence?: EvidenceScore | null | undefined;
    };

const SUGGESTIONS = [
  "How is user authentication handled?",
  "Explain the project structure",
  "Where are the HTTP API routes defined?",
];

const nav = [
  { label: "Home", icon: Home },
  { label: "Chat history", icon: History },
  { label: "Repositories", icon: FolderGit2 },
  { label: "Settings", icon: Settings },
];

function SidebarBody({
  onNew,
  onAsk,
  chats,
  activeId,
  setActiveId,
  onDelete,
  loading,
}: {
  onNew: () => void;
  onAsk: (q: string) => void;
  chats: ChatSummary[];
  activeId: string | null;
  setActiveId: (id: string) => void;
  onDelete: (id: string) => void;
  loading: boolean;
}) {
  const [q, setQ] = useState("");
  const list = chats.filter((c) => c.title.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="flex h-full flex-col gap-5 p-4">
      <Link to="/" className="flex items-center gap-3 rounded-lg">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground">
          <Code2 className="h-5 w-5" aria-hidden />
        </span>
        <span>
          <span className="block font-bold leading-tight">RepoChat</span>
          <span className="block text-xs text-muted-foreground">Ask your code. Get answers.</span>
        </span>
      </Link>

      <button
        onClick={onNew}
        className="flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
      >
        <Plus className="h-4 w-4" aria-hidden /> New chat
      </button>

      <nav aria-label="Main">
        <ul className="space-y-0.5">
          {nav.map((n) => (
            <li key={n.label}>
              <Link
                to="/chat"
                className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-muted"
              >
                <n.icon className="h-4 w-4" aria-hidden /> {n.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-labelledby="recent-h" className="min-h-0 flex-1 overflow-y-auto">
        <h2
          id="recent-h"
          className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          Recent chats
        </h2>
        <label className="relative mb-2 block">
          <span className="sr-only">Search chats</span>
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chats…"
            className="w-full rounded-lg border bg-card py-2 pl-8 pr-3 text-sm placeholder:text-muted-foreground"
          />
        </label>
        <ul className="space-y-0.5">
          {list.map((c) => (
            <li key={c.id} className="group flex items-center">
              <button
                onClick={() => setActiveId(c.id)}
                aria-current={activeId === c.id ? "true" : undefined}
                className={cn(
                  "flex min-w-0 flex-1 items-start gap-3 rounded-lg px-2 py-2 text-left",
                  activeId === c.id ? "bg-sidebar-accent" : "hover:bg-muted",
                )}
              >
                <MessageSquare
                  className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm">{c.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {c.message_count > 0 ? `${c.message_count} question(s) · ` : ""}
                    {new Date(c.updated_at).toLocaleDateString()}
                  </span>
                </span>
              </button>
              <button
                onClick={() => onDelete(c.id)}
                aria-label={`Delete chat ${c.title}`}
                className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </button>
            </li>
          ))}
          {list.length === 0 && (
            <li className="px-2 text-sm text-muted-foreground">
              {loading ? "Loading chats…" : "No chats yet."}
            </li>
          )}
        </ul>
      </section>

      <section aria-labelledby="try-h" className="rounded-xl border bg-card p-3">
        <h2 id="try-h" className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Lightbulb className="h-4 w-4 text-warning" aria-hidden /> Try asking
        </h2>
        <ul className="space-y-1">
          {SUGGESTIONS.map((s) => (
            <li key={s}>
              <button
                onClick={() => onAsk(s)}
                className="w-full rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                “{s}”
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function ChatPage() {
  const [repositories, setRepositories] = useState<RepositorySummary[]>([]);
  const [repositoryId, setRepositoryId] = useState<string | null>(null);
  const [repoDetail, setRepoDetail] = useState<RepositorySummary | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [github, setGitHub] = useState<GitHubStatus | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [sync, setSync] = useState<"idle" | "syncing" | "done" | "failed">("idle");
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | undefined>(undefined);
  const [runningAction, setRunningAction] = useState<AskAction | undefined>(undefined);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileNav, setMobileNav] = useState(false);
  const [mobileRepo, setMobileRepo] = useState(false);
  const [chatsLoading, setChatsLoading] = useState(true);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, streaming]);

  // ---- initial load -------------------------------------------------------
  const loadRepositories = useCallback(async () => {
    try {
      const page = await api.repositories.list();
      setRepositories(page.items);
      return page.items;
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not load repositories.");
      return [];
    }
  }, []);

  const loadChats = useCallback(async () => {
    setChatsLoading(true);
    try {
      const page = await api.chats.list();
      setChats(page.items);
      return page.items;
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not load chat history.");
      return [];
    } finally {
      setChatsLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const [repos, status] = await Promise.all([
        loadRepositories(),
        api.github
          .status()
          .then((value) => {
            setGitHub(value);
            return value;
          })
          .catch(() => null),
      ]);
      await loadChats();

      // Nothing registered yet: offer the public demo rather than an empty
      // picker, since it works without any credentials.
      if (repos.length === 0) {
        try {
          const demo = await api.repositories.addDemo();
          setRepositories([demo]);
          setRepositoryId(demo.id);
          setRepoDetail(demo);
          setBranch(demo.selected_branch ?? demo.default_branch);
        } catch {
          /* surfaced through the empty state */
        }
      } else {
        const first = repos[0]!;
        setRepositoryId(first.id);
        setRepoDetail(first);
        setBranch(first.selected_branch ?? first.default_branch);
      }
      void status;
    })();
  }, [loadRepositories, loadChats]);

  // ---- repository / branch selection -------------------------------------
  useEffect(() => {
    if (!repositoryId) return;
    let cancelled = false;

    void api.repositories
      .branches(repositoryId)
      .then((value) => {
        if (cancelled) return;
        setBranches(value.branches);
        setBranch((current) =>
          current && value.branches.includes(current) ? current : value.default_branch,
        );
      })
      .catch(() => {
        if (!cancelled) setBranches([]);
      });

    void api.repositories
      .get(repositoryId)
      .then((value) => {
        if (cancelled) return;
        setRepoDetail(value);
        // A repository that changed since it was indexed must not keep
        // claiming to be current.
        if (value.status === "not_indexed") setSync("idle");
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [repositoryId]);

  // ---- sync progress ------------------------------------------------------
  useEffect(() => {
    if (sync !== "syncing" || !jobId || !repositoryId) return;
    let cancelled = false;

    const timer = setInterval(() => {
      void api.indexing
        .job(repositoryId, jobId)
        .then((job) => {
          if (cancelled) return;
          if (job.status === "succeeded") {
            clearInterval(timer);
            setSync("done");
            setStatus(`${job.files_processed} files indexed`);
            void loadRepositories();
          } else if (job.status === "failed" || job.status === "cancelled") {
            clearInterval(timer);
            setSync("failed");
            setError(job.error_summary ?? "Indexing failed.");
          }
        })
        .catch(() => undefined);
    }, 1500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sync, jobId, repositoryId, loadRepositories]);

  // ---- chat selection -----------------------------------------------------
  const openChat = useCallback(async (id: string) => {
    setChatId(id);
    setMobileNav(false);
    try {
      const detail = await api.chats.get(id);
      setMessages(detail.messages.map(toUiMessage));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not open that chat.");
    }
  }, []);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    setChatId(null);
    setMessages([]);
    setMobileNav(false);
    inputRef.current?.focus();
  }, []);

  const deleteChat = useCallback(
    async (id: string) => {
      try {
        await api.chats.remove(id);
        setChats((current) => current.filter((chat) => chat.id !== id));
        if (chatId === id) newChat();
      } catch (cause) {
        setError(cause instanceof ApiError ? cause.message : "Could not delete that chat.");
      }
    },
    [chatId, newChat],
  );

  const ensureChat = useCallback(async (): Promise<string> => {
    if (chatId) return chatId;
    const chat = await api.chats.create(repositoryId, branch);
    setChatId(chat.id);
    void loadChats();
    return chat.id;
  }, [chatId, repositoryId, branch, loadChats]);

  // ---- streaming ----------------------------------------------------------
  const applyStreamEvent = useCallback((event: AskStreamEvent) => {
    switch (event.type) {
      case "start":
        break;
      case "status":
        setStatus(event.detail);
        break;
      case "delta":
        setMessages((current) => {
          const next = [...current];
          const last = next[next.length - 1];
          if (last && last.role === "assistant") {
            next[next.length - 1] = { ...last, text: last.text + event.text };
          }
          return next;
        });
        break;
      case "final":
        setMessages((current) => {
          const next = [...current];
          const last = next[next.length - 1];
          if (last && last.role === "assistant") {
            next[next.length - 1] = {
              ...last,
              streaming: false,
              text: event.answer.answer,
              answer: event.answer,
              evidence: event.evidence,
            };
          }
          return next;
        });
        break;
      case "error":
        setMessages((current) => {
          const next = [...current];
          const last = next[next.length - 1];
          if (last && last.role === "assistant") {
            next[next.length - 1] = { ...last, streaming: false, error: event.message };
          }
          return next;
        });
        break;
      case "done":
        break;
    }
  }, []);

  const send = useCallback(
    async (
      text: string,
      options: { action?: AskAction | undefined; target?: string | undefined } = {},
    ) => {
      const trimmed = text.trim();
      if (!trimmed || streaming) return;
      if (!repositoryId) {
        setError("Choose or add a repository first.");
        return;
      }
      setError(null);
      setMobileNav(false);
      setMobileRepo(false);

      const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      const question = options.action ? actionQuestion(options.action, options.target) : trimmed;

      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "user", text: question, time },
        { id: crypto.randomUUID(), role: "assistant", text: "", time, streaming: true },
      ]);
      setInput("");
      setStreaming(true);
      setStatus(null);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const id = await ensureChat();

        await api.ask.stream(
          { chat_id: id, repository_id: repositoryId, question },
          {
            onEvent: (event: AskStreamEvent) => applyStreamEvent(event),
          },
          controller.signal,
        );
      } catch (cause) {
        const aborted = cause instanceof ApiError && cause.isAborted;
        setMessages((current) => {
          const next = [...current];
          const last = next[next.length - 1];
          if (last && last.role === "assistant") {
            next[next.length - 1] = {
              ...last,
              streaming: false,
              error: aborted
                ? "Stopped."
                : cause instanceof ApiError
                  ? cause.message
                  : "The request failed.",
            };
          }
          return next;
        });
        if (!aborted && cause instanceof ApiError && !cause.retryable) {
          // Nothing here leaves the UI stuck.
          setError(cause.message);
        }
      } finally {
        setStreaming(false);
        setStatus(null);
        abortRef.current = null;
        void loadChats();
      }
    },
    [streaming, repositoryId, ensureChat, loadChats, applyStreamEvent],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const doSync = useCallback(async () => {
    if (!repositoryId || sync === "syncing") return;
    setSync("syncing");
    setError(null);
    try {
      const job = await api.indexing.sync(repositoryId, branch ?? undefined);
      setJobId(job.id);
      setStatus("Indexing queued");
    } catch (cause) {
      setSync("failed");
      setError(cause instanceof ApiError ? cause.message : "Could not start indexing.");
    }
  }, [repositoryId, branch, sync]);

  const addDemo = useCallback(async () => {
    setError(null);
    try {
      const demo = await api.repositories.addDemo();
      await loadRepositories();
      setRepositoryId(demo.id);
      setRepoDetail(demo);
      setBranch(demo.selected_branch ?? demo.default_branch);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not add the demo repository.");
    }
  }, [loadRepositories]);

  const runAction = useCallback(
    (action: AskAction, target: string | undefined) => {
      setSelectedPath(action === "explain_file" ? target : selectedPath);
      void send(actionQuestion(action, target), { action, target });
    },
    [send, selectedPath],
  );

  const repoChip = useMemo(() => {
    if (!repoDetail) return null;
    return {
      fullName: repoDetail.full_name,
      branch: branch ?? repoDetail.default_branch,
      status: repoDetail.status,
      indexed: repoDetail.status === "ready" && Boolean(repoDetail.indexed_commit_sha),
    };
  }, [repoDetail, branch]);

  const sidebar = (
    <SidebarBody
      onNew={newChat}
      onAsk={(q) => void send(q)}
      chats={chats}
      activeId={chatId}
      setActiveId={(id) => void openChat(id)}
      onDelete={(id) => void deleteChat(id)}
      loading={chatsLoading}
    />
  );

  const panel = (
    <RepoPanel
      repositoryId={repositoryId}
      selectedPath={selectedPath}
      onQuickAction={runAction}
      runningAction={runningAction}
    />
  );

  return (
    <div className="flex h-dvh w-full bg-background">
      <a
        href="#chat-main"
        className="skip-link rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground"
      >
        Skip to conversation
      </a>

      {sidebarOpen && (
        <aside aria-label="Chats" className="hidden w-72 shrink-0 border-r bg-sidebar lg:block">
          {sidebar}
        </aside>
      )}
      <Sheet open={mobileNav} onOpenChange={setMobileNav}>
        <SheetContent side="left" className="w-80 bg-sidebar p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation and chats</SheetTitle>
          </SheetHeader>
          {sidebar}
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b bg-card/70 px-3 py-2.5 backdrop-blur sm:px-5">
          <IconBtn label="Open navigation" className="lg:hidden" onClick={() => setMobileNav(true)}>
            <PanelLeft className="h-5 w-5" />
          </IconBtn>
          <IconBtn
            label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
            className="hidden lg:grid"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            pressed={sidebarOpen}
          >
            <PanelLeft className="h-5 w-5" />
          </IconBtn>

          {repositories.length > 0 ? (
            <Select
              value={repositoryId ?? ""}
              onValueChange={(value) => {
                const repo = repositories.find((r) => r.id === value);
                setRepositoryId(value);
                if (repo) {
                  setRepoDetail(repo);
                  setBranch(repo.selected_branch ?? repo.default_branch);
                }
                setSelectedPath(undefined);
              }}
            >
              <SelectTrigger
                aria-label="Selected repository"
                className="h-9 w-auto min-w-0 max-w-[46vw] gap-2 bg-card"
              >
                <Github className="h-4 w-4 shrink-0" aria-hidden />
                <span className="truncate font-medium">
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                {repositories.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.owner}/{r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <button
              onClick={() => void addDemo()}
              className="flex h-9 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted"
            >
              <Github className="h-4 w-4 shrink-0" aria-hidden />
              Try a demo repo
            </button>
          )}

          {branches.length > 0 && (
            <Select value={branch ?? undefined} onValueChange={setBranch}>
              <SelectTrigger
                aria-label="Selected branch"
                className="hidden h-9 w-auto gap-2 bg-card sm:flex"
              >
                <GitBranch className="h-4 w-4" aria-hidden />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {branches.map((b) => (
                  <SelectItem key={b} value={b}>
                    {b}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="ml-auto flex items-center gap-2">
            {repoChip && !repoChip.indexed && (
              <span className="hidden items-center gap-1 rounded-full bg-warning-soft px-2.5 py-0.5 text-[11px] font-medium text-warning sm:inline-flex">
                Not indexed
              </span>
            )}
            <button
              onClick={() => void doSync()}
              disabled={!repositoryId || sync === "syncing"}
              className="flex h-9 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted disabled:opacity-70"
            >
              {sync === "done" ? (
                <Check className="h-4 w-4 text-success" aria-hidden />
              ) : sync === "syncing" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden />
              )}
              <span className="hidden sm:inline">
                {sync === "syncing"
                  ? "Syncing…"
                  : sync === "done"
                    ? "Synced"
                    : repoChip?.indexed
                      ? "Sync repo"
                      : "Index repo"}
              </span>
              <span className="sr-only sm:hidden">
                {sync === "syncing" ? "Syncing repository" : "Index repository"}
              </span>
            </button>
            <span role="status" className="sr-only">
              {status ?? ""}
            </span>

            {github && !github.connected && github.oauth_configured && github.connect_url && (
              <a
                href={github.connect_url}
                className="hidden h-9 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted sm:flex"
              >
                <Github className="h-4 w-4" aria-hidden /> Connect GitHub
              </a>
            )}
            {github?.connected && (
              <span
                className="hidden items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-1 text-[11px] font-medium text-success sm:inline-flex"
                title={`Connected as ${github.login}`}
              >
                <Github className="h-3.5 w-3.5" aria-hidden />
                {github.login}
              </span>
            )}

            <IconBtn
              label="Open repository panel"
              className="xl:hidden"
              onClick={() => setMobileRepo(true)}
            >
              <PanelRight className="h-5 w-5" />
            </IconBtn>
          </div>
        </header>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 border-b bg-destructive/10 px-4 py-2.5 text-sm text-destructive sm:px-6"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">{error}</span>
            <button
              onClick={() => setError(null)}
              className="shrink-0 underline underline-offset-2"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <main id="chat-main" className="flex min-w-0 flex-1 flex-col">
            <div className="flex-1 overflow-y-auto">
              <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
                <section className="flex gap-4 rounded-2xl border bg-primary-soft/60 p-5">
                  <span className="hidden h-12 w-12 shrink-0 place-items-center rounded-xl bg-card text-primary sm:grid">
                    <BookOpen className="h-6 w-6" aria-hidden />
                  </span>
                  <div>
                    <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
                      Ask questions about <span className="text-gradient">your codebase</span>
                    </h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Answers cite the exact files and lines they came from.
                    </p>
                    <p className="mt-3 flex flex-wrap gap-2 text-xs">
                      {repoChip && (
                        <>
                          <ContextChip>
                            <Github className="h-3.5 w-3.5" aria-hidden />
                            {repoChip.fullName}
                          </ContextChip>
                          <ContextChip>
                            <GitBranch className="h-3.5 w-3.5" aria-hidden />
                            {repoChip.branch}
                          </ContextChip>
                          <ContextChip>
                            {repoChip.indexed ? "Indexed" : "Not indexed yet"}
                          </ContextChip>
                        </>
                      )}
                    </p>
                  </div>
                </section>

                <ol aria-label="Conversation" aria-live="polite" className="space-y-6">
                  {messages.length === 0 && (
                    <li className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                      {repositoryId
                        ? "New conversation. Ask anything about this repository."
                        : "Add or connect a repository to get started."}
                    </li>
                  )}
                  {messages.map((m) =>
                    m.role === "user" ? (
                      <li key={m.id} className="flex justify-end">
                        <div className="flex max-w-[85%] items-start gap-3 rounded-2xl bg-primary-soft px-4 py-3">
                          <User className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                          <p className="text-[15px]">
                            <span className="sr-only">You asked: </span>
                            {m.text}
                          </p>
                          <time className="mt-1 shrink-0 text-[11px] text-muted-foreground">
                            {m.time}
                          </time>
                        </div>
                      </li>
                    ) : (
                      <li key={m.id} className="flex gap-3">
                        <span
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary"
                          aria-hidden
                        >
                          <Bot className="h-4 w-4" />
                        </span>
                        <article
                          aria-label="Assistant answer"
                          className="min-w-0 flex-1 rounded-2xl border bg-card p-5 shadow-soft"
                        >
                          {m.error ? (
                            <p className="flex items-start gap-2 text-sm text-destructive">
                              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                              {m.error}
                            </p>
                          ) : m.answer ? (
                            <>
                              <p className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                Answered from{" "}
                                <ContextChip>{repoChip?.fullName ?? "repository"}</ContextChip> on{" "}
                                <ContextChip>{repoChip?.branch ?? branch}</ContextChip> ·{" "}
                                {m.answer.citations.length} file
                                {m.answer.citations.length === 1 ? "" : "s"}
                              </p>
                              <AnswerView
                                answer={m.answer.answer}
                                citations={m.answer.citations}
                                followUpQuestions={m.answer.follow_up_questions}
                                insufficientEvidence={m.answer.insufficient_evidence}
                                evidence={m.evidence ?? null}
                              />
                            </>
                          ) : (
                            <p className="text-sm text-muted-foreground" role="status">
                              {m.text || "Reading the source…"}
                            </p>
                          )}
                        </article>
                      </li>
                    ),
                  )}
                  {streaming && (
                    <li
                      className="flex items-center gap-3 text-sm text-muted-foreground"
                      role="status"
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
                        <Bot className="h-4 w-4 animate-pulse" aria-hidden />
                      </span>
                      {status ?? "Searching the indexed code…"}
                    </li>
                  )}
                </ol>
                <div ref={endRef} />
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
              className="border-t bg-background px-4 py-3 sm:px-6"
            >
              <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border bg-card p-2 shadow-soft focus-within:border-primary/50">
                <label htmlFor="ask" className="sr-only">
                  Ask a question about your codebase
                </label>
                <textarea
                  id="ask"
                  ref={inputRef}
                  autoFocus
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send(input);
                    }
                  }}
                  placeholder="Ask a question about your codebase…"
                  className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-1 py-2 text-[15px] outline-none placeholder:text-muted-foreground focus-visible:outline-none"
                />
                {streaming ? (
                  <button
                    type="button"
                    onClick={stop}
                    aria-label="Stop generating"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border bg-card hover:bg-muted"
                  >
                    <Square className="h-4 w-4" aria-hidden />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim() || !repositoryId}
                    aria-label="Send question"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    <SendHorizontal className="h-5 w-5" aria-hidden />
                  </button>
                )}
              </div>
              <p className="mx-auto mt-1.5 max-w-3xl text-center text-[11px] text-muted-foreground">
                Enter to send · Shift+Enter for a new line
              </p>
            </form>
          </main>

          <aside
            aria-label="Repository"
            className="hidden w-80 shrink-0 overflow-y-auto border-l p-4 xl:block"
          >
            {panel}
          </aside>
        </div>
      </div>

      <Sheet open={mobileRepo} onOpenChange={setMobileRepo}>
        <SheetContent side="right" className="w-[22rem] max-w-full overflow-y-auto p-4">
          <SheetHeader className="mb-2 p-0">
            <SheetTitle>Repository</SheetTitle>
          </SheetHeader>
          {panel}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/**
 * Rebuilds a stored turn for display.
 *
 * An interrupted or failed message is shown with its error, not as if it were
 * a finished answer - that distinction is the whole reason the server records
 * the status separately from the content.
 */
function toUiMessage(message: StoredMessage): UiMessage {
  const time = timeOf(message.created_at);
  if (message.role === "user") {
    return { id: message.id, role: "user", text: message.content ?? "", time };
  }
  return {
    id: message.id,
    role: "assistant",
    text: message.answer?.answer ?? message.content ?? "",
    time,
    answer: message.answer ?? undefined,
    error:
      message.status === "interrupted"
        ? "This response was interrupted before it finished."
        : message.status === "failed"
          ? "This response failed."
          : undefined,
  };
}

function timeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** Mirrors the server-side action prompts so the sent question is honest. */
function actionQuestion(action: AskAction, target: string | undefined): string {
  switch (action) {
    case "explain_file":
      return `Explain what \`${target}\` does: its purpose, the main symbols it defines, what it depends on, and who calls into it. Cite the code you describe.`;
    case "summarize_repository":
      return "Summarize this repository: its architecture, the main directories and their responsibilities, the entry points, the major modules, how tests are set up, and how it is configured. Cite representative files.";
    case "find_similar_code":
      return `Find code that does something similar to \`${target ?? "the main entry point"}\`. Explain each and how they differ.`;
    case "show_dependencies":
      return target
        ? `What does \`${target}\` import and depend on, and what imports it? Say plainly where you cannot verify a reference statically.`
        : "What are the main dependencies of this project, and which files import what? Cite the import statements.";
    case "explain_symbol":
      return `Explain \`${target}\`: its inputs, outputs, side effects, callers, and tests. If the code does not show them, say so.`;
    case "find_api_endpoints":
      return "Find the HTTP API endpoints. For each give the route, method, request and response shape, authentication dependency, and defining file.";
    case "explain_data_flow":
      return `Trace the data flow ${target ? `for \`${target}\`` : "through the main request path"}. Cite every step and stop where the code stops.`;
    case "onboarding_guide":
      return "Write an onboarding guide for a new contributor: how to install and run it, where the code lives, key concepts, where to make a common change, and how tests run. Cite each instruction.";
  }
}

function ContextChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-0.5 font-mono text-[11px] text-foreground">
      {children}
    </span>
  );
}

function IconBtn({
  label,
  children,
  className,
  pressed,
  ...rest
}: {
  label: string;
  children: ReactNode;
  className?: string;
  pressed?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        "grid h-10 w-10 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground",
        className,
      )}
      {...rest}
    >
      <span aria-hidden>{children}</span>
    </button>
  );
}
