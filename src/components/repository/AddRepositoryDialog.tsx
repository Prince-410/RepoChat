import React, { useEffect, useMemo, useState } from "react";
import { useAppState } from "@/hooks/useAppState";
import {
  AlertTriangle,
  FolderGit2,
  Github as GithubGlyph,
  Globe2,
  Loader2,
  Lock,
  Plus,
  Search,
  X,
} from "lucide-react";

export function AddRepositoryDialog() {
  const {
    addRepositoryDialogOpen,
    setAddRepositoryDialogOpen,
    availableRepositories,
    availableRepositoriesLoading,
    availableRepositoriesError,
    loadAvailableRepositories,
    addRepository,
    addingRepositoryId,
    repositories,
    githubConnected,
    oauthConfigured,
    setGithubDialogOpen,
  } = useAppState();

  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!addRepositoryDialogOpen) return;
    setQuery("");
    if (githubConnected) void loadAvailableRepositories();
  }, [addRepositoryDialogOpen, githubConnected, loadAvailableRepositories]);

  useEffect(() => {
    if (!addRepositoryDialogOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAddRepositoryDialogOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [addRepositoryDialogOpen, setAddRepositoryDialogOpen]);

  const connectedNames = useMemo(
    () => new Set(repositories.map((repo) => repo.fullName.toLowerCase())),
    [repositories],
  );

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return availableRepositories;
    return availableRepositories.filter((option) =>
      `${option.full_name} ${option.description ?? ""}`.toLowerCase().includes(term),
    );
  }, [availableRepositories, query]);

  if (!addRepositoryDialogOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex animate-in items-center justify-center bg-black/60 p-4 backdrop-blur-xs fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-repository-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) setAddRepositoryDialogOpen(false);
      }}
    >
      <div className="relative flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-border bg-card shadow-2xl">
        {/* Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-5">
          <div className="flex items-center gap-2">
            <FolderGit2 className="size-4 text-olive" />
            <h2 id="add-repository-title" className="text-sm font-bold text-foreground">
              Add a repository
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setAddRepositoryDialogOpen(false)}
            aria-label="Close add repository dialog"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        {!githubConnected ? (
          <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
            <GithubGlyph className="size-8 text-muted-foreground" />
            <div>
              <p className="text-sm font-semibold text-foreground">Connect GitHub first</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {oauthConfigured
                  ? "RepoChat can only list repositories your GitHub account authorizes."
                  : "GitHub OAuth is not configured on this server."}
              </p>
            </div>
            <button
              type="button"
              disabled={!oauthConfigured}
              onClick={() => {
                setAddRepositoryDialogOpen(false);
                setGithubDialogOpen(true);
              }}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-foreground px-4 text-sm font-semibold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <GithubGlyph className="size-4" />
              Connect GitHub
            </button>
          </div>
        ) : (
          <>
            {/* Search */}
            <div className="shrink-0 border-b border-border px-5 py-3">
              <div className="relative flex items-center">
                <Search className="absolute left-2.5 size-3.5 text-muted-foreground" />
                <input
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Filter repositories…"
                  aria-label="Filter repositories"
                  className="w-full rounded-md border border-border bg-background py-2 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-olive focus:outline-none"
                />
              </div>
            </div>

            {/* List */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3 scrollbar-thin">
              {availableRepositoriesLoading && (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-olive" />
                  Loading repositories from GitHub…
                </div>
              )}

              {!availableRepositoriesLoading && availableRepositoriesError && (
                <div className="mb-2 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-[11px] text-muted-foreground">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                  <span>{availableRepositoriesError}</span>
                </div>
              )}

              {!availableRepositoriesLoading && visible.length === 0 && (
                <p className="px-3 py-10 text-center text-xs text-muted-foreground">
                  {availableRepositories.length === 0
                    ? "The GitHub account has no repositories to add."
                    : "No repositories match that filter."}
                </p>
              )}

              <ul className="space-y-1">
                {visible.map((option) => {
                  const alreadyAdded = connectedNames.has(option.full_name.toLowerCase());
                  const adding = addingRepositoryId === option.id;
                  return (
                    <li
                      key={option.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-transparent px-2.5 py-2 hover:border-border hover:bg-muted/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {option.private ? (
                            <Lock className="size-3 shrink-0 text-ember" />
                          ) : (
                            <Globe2 className="size-3 shrink-0 text-olive" />
                          )}
                          <span className="truncate font-mono text-xs font-semibold text-foreground">
                            {option.full_name}
                          </span>
                        </div>
                        {option.description && (
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                            {option.description}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void addRepository(option)}
                        disabled={alreadyAdded || addingRepositoryId !== null}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {adding ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <Plus className="size-3" />
                        )}
                        <span>{alreadyAdded ? "Added" : adding ? "Adding…" : `Add`}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <p className="shrink-0 border-t border-border px-5 py-2.5 text-[10px] text-muted-foreground">
              Private repositories are read with the token you authorized. Nothing is indexed until
              you add it.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
