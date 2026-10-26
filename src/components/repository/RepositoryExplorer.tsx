import React from "react";
import { useAppState } from "@/hooks/useAppState";
import { RepositoryTree } from "@/components/repository/RepositoryTree";
import { RepositoryStats } from "@/components/repository/RepositoryStats";
import {
  BookOpenText,
  Boxes,
  FileQuestion,
  FolderGit2,
  Loader2,
  RefreshCw,
  SearchCode,
  X,
} from "lucide-react";
import { humanizeIndexStep, repositoryStatusLabel, shortCommit } from "@/lib/view-models";
import { cn } from "@/lib/utils";

interface RepositoryExplorerProps {
  className?: string;
  isMobileDrawer?: boolean;
}

export function RepositoryExplorer({ className, isMobileDrawer = false }: RepositoryExplorerProps) {
  const {
    activeRepo,
    activeBranch,
    sendMessage,
    setMobileExplorerOpen,
    isSyncing,
    syncProgress,
    syncActiveRepo,
    canAsk,
    repoLoading,
  } = useAppState();

  const handleQuickAction = (actionPrompt: string) => {
    if (!canAsk) return;
    void sendMessage(actionPrompt);
    if (isMobileDrawer) {
      setMobileExplorerOpen(false);
    }
  };

  const indexingThisRepo =
    isSyncing &&
    syncProgress !== null &&
    activeRepo !== null &&
    syncProgress.repositoryId === activeRepo.id;
  const needsIndex =
    activeRepo !== null &&
    !indexingThisRepo &&
    !(activeRepo.status === "queued" || activeRepo.status === "indexing") &&
    (activeRepo.status !== "ready" ||
      !activeRepo.indexedCommitSha ||
      activeBranch !== (activeRepo.selectedBranch ?? activeRepo.defaultBranch));

  return (
    <aside
      aria-label="Repository"
      className={cn(
        "flex h-full w-full flex-col border-l border-border bg-card text-card-foreground",
        className,
      )}
    >
      {/* Header */}
      <div className="flex h-14 items-center justify-between border-b border-border px-4">
        <div className="flex min-w-0 items-center gap-2">
          <FolderGit2 className="size-4 shrink-0 text-olive" />
          <h2 className="truncate text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Repository Explorer
          </h2>
        </div>
        {isMobileDrawer && (
          <button
            type="button"
            onClick={() => setMobileExplorerOpen(false)}
            aria-label="Close repository explorer"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 space-y-6 overflow-y-auto p-4 scrollbar-thin">
        {!activeRepo ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            {repoLoading ? (
              <Loader2 className="size-5 animate-spin text-olive" />
            ) : (
              <FolderGit2 className="size-6 text-muted-foreground" />
            )}
            <p className="text-xs text-muted-foreground">
              {repoLoading ? "Loading repositories…" : "No repository selected."}
            </p>
          </div>
        ) : (
          <>
            {/* Index status */}
            <div className="space-y-2 rounded-lg border border-border bg-background p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-foreground">
                  {indexingThisRepo ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-olive" />
                  ) : (
                    <RefreshCw className="size-3.5 shrink-0 text-olive" />
                  )}
                  <span className="truncate">
                    {indexingThisRepo && syncProgress
                      ? humanizeIndexStep(syncProgress.step)
                      : repositoryStatusLabel(activeRepo.status)}
                  </span>
                </span>
                {indexingThisRepo && syncProgress ? (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {syncProgress.percent}%
                  </span>
                ) : (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {shortCommit(activeRepo.indexedCommitSha) || "—"}
                  </span>
                )}
              </div>

              {indexingThisRepo && syncProgress && (
                <>
                  <div
                    className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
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
                  <p className="text-[10px] text-muted-foreground">
                    {syncProgress.filesProcessed.toLocaleString()} of{" "}
                    {syncProgress.filesDiscovered.toLocaleString()} files processed
                  </p>
                </>
              )}

              {!indexingThisRepo && needsIndex && (
                <button
                  type="button"
                  onClick={() => void syncActiveRepo()}
                  disabled={isSyncing}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md bg-foreground px-2.5 text-[11px] font-semibold text-background hover:opacity-90 disabled:opacity-60"
                >
                  <RefreshCw className="size-3" />
                  <span>Index this branch</span>
                </button>
              )}
            </div>

            {/* Quick Actions */}
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Quick Actions
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleQuickAction(`Summarize repository ${activeRepo.fullName}`)}
                  disabled={!canAsk}
                  className="group flex flex-col rounded-lg border border-border bg-background p-2 text-left text-xs transition-colors hover:border-olive hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <BookOpenText className="mb-1 size-3.5 text-olive" />
                  <span className="text-[11px] font-semibold text-foreground">Summarize</span>
                  <span className="text-[10px] text-muted-foreground">High-level tour</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleQuickAction(`Explain the project structure and primary files`)
                  }
                  disabled={!canAsk}
                  className="group flex flex-col rounded-lg border border-border bg-background p-2 text-left text-xs transition-colors hover:border-olive hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FileQuestion className="mb-1 size-3.5 text-ember" />
                  <span className="text-[11px] font-semibold text-foreground">Structure</span>
                  <span className="text-[10px] text-muted-foreground">Key modules</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleQuickAction(`Show dependencies and package setup for this repo`)
                  }
                  disabled={!canAsk}
                  className="group flex flex-col rounded-lg border border-border bg-background p-2 text-left text-xs transition-colors hover:border-olive hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Boxes className="mb-1 size-3.5 text-sun" />
                  <span className="text-[11px] font-semibold text-foreground">Dependencies</span>
                  <span className="text-[10px] text-muted-foreground">Libraries & tools</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleQuickAction(
                      `Find similar code and common design patterns in ${activeRepo.name}`,
                    )
                  }
                  disabled={!canAsk}
                  className="group flex flex-col rounded-lg border border-border bg-background p-2 text-left text-xs transition-colors hover:border-olive hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <SearchCode className="mb-1 size-3.5 text-olive" />
                  <span className="text-[11px] font-semibold text-foreground">Patterns</span>
                  <span className="text-[10px] text-muted-foreground">Code paradigms</span>
                </button>
              </div>
            </div>

            {/* File Tree */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Files ({activeBranch})
                </p>
                <span className="shrink-0 text-[10px] text-muted-foreground">Drag to ask</span>
              </div>
              <div className="rounded-lg border border-border bg-background p-2">
                {activeRepo.fileTree.length > 0 ? (
                  <RepositoryTree nodes={activeRepo.fileTree} />
                ) : (
                  <p className="px-2 py-3 text-center text-[11px] text-muted-foreground">
                    {activeRepo.status === "ready"
                      ? "No files were indexed for this branch."
                      : "The file tree appears once indexing finishes."}
                  </p>
                )}
              </div>
            </div>

            {/* Repository Stats */}
            <RepositoryStats repository={activeRepo} />
          </>
        )}
      </div>
    </aside>
  );
}
