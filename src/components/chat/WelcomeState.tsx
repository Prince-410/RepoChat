import React from "react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { useAppState } from "@/hooks/useAppState";
import {
  ArrowRight,
  Database,
  FolderGit2,
  FolderTree,
  KeyRound,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { GithubIcon } from "@/components/landing/GithubIcon";
import { humanizeIndexStep, repositoryStatusLabel } from "@/lib/view-models";

const SUGGESTIONS = [
  {
    icon: FolderTree,
    label: "How is this project structured?",
    desc: "Explore directory organization, entry points and packages",
  },
  {
    icon: KeyRound,
    label: "Explain the authentication flow.",
    desc: "Understand session guards, tokens, cookies and middleware",
  },
  {
    icon: Network,
    label: "Where are the API routes defined?",
    desc: "Trace route handlers, methods and payload structures",
  },
  {
    icon: Database,
    label: "How does data move through the app?",
    desc: "Follow state transitions, server actions and component props",
  },
];

export function WelcomeState() {
  const {
    sendMessage,
    activeRepo,
    activeBranch,
    githubConnected,
    repositories,
    repoLoading,
    isSyncing,
    syncProgress,
    syncActiveRepo,
    blockedReason,
    canAsk,
    setAddRepositoryDialogOpen,
    setGithubDialogOpen,
    addDemoRepository,
    addingDemo,
  } = useAppState();

  const indexingThisRepo =
    isSyncing &&
    syncProgress !== null &&
    activeRepo !== null &&
    syncProgress.repositoryId === activeRepo.id;
  const showSuggestions = githubConnected && activeRepo !== null && canAsk;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center px-4 py-8 text-center">
      {/* Frog Mascot in Empty/Welcome State */}
      <FrogMascot variant="empty" size={96} className="mb-2" />

      {/* Repository badge */}
      {activeRepo ? (
        <div className="mb-3 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
          <Sparkles className="size-3 text-ember" />
          <span>Repository</span>
          <span className="font-semibold text-foreground">{activeRepo.fullName}</span>
          <span className="font-mono text-[11px] text-olive">({activeBranch})</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">
            {repositoryStatusLabel(activeRepo.status)}
          </span>
        </div>
      ) : (
        <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
          <FolderGit2 className="size-3 text-olive" />
          <span>No repository connected yet</span>
        </div>
      )}

      <h2 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
        {!githubConnected
          ? "Connect GitHub to read your codebase."
          : showSuggestions
            ? "Ask questions about your codebase."
            : "Get this repository ready to answer."}
      </h2>
      <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground sm:text-base">
        {!githubConnected
          ? "RepoChat answers questions about repositories you authorize. Your access token never reaches the browser."
          : showSuggestions
            ? "Every answer cites the exact files and lines it used, pinned to the indexed commit."
            : (blockedReason ?? "Preparing your workspace…")}
      </p>

      {/* Not connected */}
      {!githubConnected && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setGithubDialogOpen(true)}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-foreground px-5 text-sm font-semibold text-background transition-opacity hover:opacity-90 active:scale-98"
          >
            <GithubIcon className="size-4" />
            <span>Connect GitHub</span>
            <ArrowRight className="size-4" />
          </button>
        </div>
      )}

      {/* Connected but no repositories */}
      {githubConnected && !repoLoading && repositories.length === 0 && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setAddRepositoryDialogOpen(true)}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-foreground px-4 text-sm font-semibold text-background transition-opacity hover:opacity-90"
          >
            <Plus className="size-4" />
            <span>Add repository</span>
          </button>
          <button
            type="button"
            onClick={() => void addDemoRepository()}
            disabled={addingDemo}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-60"
          >
            {addingDemo ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <FolderGit2 className="size-4 text-olive" />
            )}
            <span>{addingDemo ? "Adding demo…" : "Try a demo repo"}</span>
          </button>
        </div>
      )}

      {/* Index progress or index call to action */}
      {githubConnected && activeRepo && (!canAsk || indexingThisRepo) && (
        <div className="mt-6 w-full max-w-md rounded-xl border border-border bg-card p-4 text-left">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              {indexingThisRepo ? (
                <Loader2 className="size-3.5 animate-spin text-olive" />
              ) : (
                <RefreshCw className="size-3.5 text-ember" />
              )}
              <span>
                {indexingThisRepo && syncProgress
                  ? humanizeIndexStep(syncProgress.step)
                  : repositoryStatusLabel(activeRepo.status)}
              </span>
            </div>
            {indexingThisRepo && syncProgress && (
              <span className="font-mono text-[11px] text-muted-foreground">
                {syncProgress.percent}%
              </span>
            )}
          </div>

          {indexingThisRepo && syncProgress && (
            <div
              className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label="Repository indexing progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={syncProgress.percent}
            >
              <div
                className="h-full rounded-full bg-olive transition-all"
                style={{ width: `${syncProgress.percent}%` }}
              />
            </div>
          )}

          {!indexingThisRepo &&
            !(activeRepo.status === "queued" || activeRepo.status === "indexing") && (
              <button
                type="button"
                onClick={() => void syncActiveRepo()}
                disabled={isSyncing}
                className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-md bg-foreground px-3 text-xs font-semibold text-background hover:opacity-90 disabled:opacity-60"
              >
                <RefreshCw className="size-3.5" />
                <span>
                  {activeRepo.status === "ready" ? "Index this branch" : "Index repository"}
                </span>
              </button>
            )}
        </div>
      )}

      {/* Suggested question cards, only when the backend can actually answer */}
      {showSuggestions && (
        <div className="mt-8 grid w-full gap-3 text-left sm:grid-cols-2">
          {SUGGESTIONS.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={index}
                type="button"
                onClick={() => sendMessage(item.label)}
                className="group flex flex-col justify-between rounded-xl border border-border bg-card p-4 transition-all hover:border-olive/60 hover:bg-surface hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember active:scale-98"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-olive/10 text-olive transition-colors group-hover:bg-olive group-hover:text-white">
                    <Icon className="size-4" />
                  </div>
                  <ArrowRight className="size-4 text-muted-foreground opacity-40 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100" />
                </div>
                <div className="mt-3">
                  <h3 className="text-xs font-semibold text-foreground transition-colors group-hover:text-ember sm:text-sm">
                    {item.label}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-normal text-muted-foreground">
                    {item.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
