import React from "react";
import { useAppState } from "@/hooks/useAppState";
import {
  GitBranch,
  FolderGit2,
  RefreshCw,
  Sun,
  Moon,
  Settings,
  Menu,
  ChevronDown,
  Layers,
  Plus,
  Github as GithubGlyph,
  Loader2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { humanizeIndexStep, repositoryStatusLabel } from "@/lib/view-models";

export function TopBar() {
  const {
    repositories,
    activeRepo,
    activeBranch,
    branches,
    branchesLoading,
    setActiveRepoById,
    setActiveBranch,
    isSyncing,
    syncProgress,
    syncActiveRepo,
    theme,
    toggleTheme,
    setSettingsOpen,
    setMobileSidebarOpen,
    setMobileExplorerOpen,
    toggleExplorer,
    setAddRepositoryDialogOpen,
    addDemoRepository,
    addingDemo,
    githubConnected,
    setGithubDialogOpen,
  } = useAppState();

  const progress =
    isSyncing && syncProgress && activeRepo && syncProgress.repositoryId === activeRepo.id
      ? syncProgress
      : null;

  const branchOptions = branches.length > 0 ? branches : activeRepo ? [activeBranch] : [];

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3 sm:px-4">
      {/* Left controls: Mobile menu trigger + Repo/Branch selectors */}
      <div className="flex min-w-0 items-center gap-2">
        {/* Mobile sidebar trigger */}
        <button
          type="button"
          onClick={() => setMobileSidebarOpen(true)}
          aria-label="Open navigation"
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-foreground hover:bg-muted md:hidden"
        >
          <Menu className="size-4" />
        </button>

        {/* Repository selector dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Selected repository"
              className="inline-flex h-9 min-w-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember sm:px-3 sm:text-sm"
            >
              <FolderGit2 className="size-3.5 shrink-0 text-olive" />
              <span className="max-w-[110px] truncate sm:max-w-[180px]">
                {activeRepo ? activeRepo.fullName : "Select repository"}
              </span>
              <ChevronDown className="size-3 shrink-0 text-muted-foreground opacity-70" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64 border-border bg-card">
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Repositories
            </DropdownMenuLabel>
            <DropdownMenuSeparator className="bg-border" />
            {repositories.length === 0 && (
              <div className="px-2 py-2 text-[11px] text-muted-foreground">
                {githubConnected ? "No repositories connected yet." : "Connect GitHub to begin."}
              </div>
            )}
            {repositories.map((repo) => (
              <DropdownMenuItem
                key={repo.id}
                onClick={() => setActiveRepoById(repo.id)}
                className={`flex cursor-pointer items-center justify-between gap-2 text-xs font-medium ${
                  repo.id === activeRepo?.id ? "bg-muted font-bold text-ember" : "text-foreground"
                }`}
              >
                <span className="truncate">{repo.fullName}</span>
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {repo.status === "ready"
                    ? (repo.language ?? "—")
                    : repositoryStatusLabel(repo.status)}
                </span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator className="bg-border" />
            {githubConnected ? (
              <>
                <DropdownMenuItem
                  onClick={() => setAddRepositoryDialogOpen(true)}
                  className="cursor-pointer text-xs font-semibold text-foreground"
                >
                  <Plus className="size-3.5 text-olive" />
                  <span>Add repository</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => void addDemoRepository()}
                  disabled={addingDemo}
                  className="cursor-pointer text-xs text-muted-foreground"
                >
                  {addingDemo ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <FolderGit2 className="size-3.5" />
                  )}
                  <span>{addingDemo ? "Adding demo…" : "Try a demo repository"}</span>
                </DropdownMenuItem>
              </>
            ) : (
              <DropdownMenuItem
                onClick={() => setGithubDialogOpen(true)}
                className="cursor-pointer text-xs font-semibold text-foreground"
              >
                <GithubGlyph className="size-3.5" />
                <span>Connect GitHub</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Branch selector dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={!activeRepo}
              aria-label="Selected branch"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember disabled:cursor-not-allowed disabled:opacity-50 sm:px-2.5"
            >
              <GitBranch className="size-3.5 shrink-0 text-ember" />
              <span className="max-w-[70px] truncate font-mono text-[11px] sm:max-w-[110px]">
                {activeRepo ? activeBranch || "—" : "branch"}
              </span>
              {branchesLoading ? (
                <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
              ) : (
                <ChevronDown className="size-3 shrink-0 text-muted-foreground opacity-70" />
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48 border-border bg-card">
            <DropdownMenuLabel className="text-xs font-mono text-muted-foreground">
              {activeRepo ? `Branches · ${activeRepo.name}` : "Branches"}
            </DropdownMenuLabel>
            <DropdownMenuSeparator className="bg-border" />
            {branchOptions.length === 0 ? (
              <div className="px-2 py-2 text-[11px] text-muted-foreground">
                {branchesLoading ? "Loading branches…" : "No branches available."}
              </div>
            ) : (
              branchOptions.map((branch) => (
                <DropdownMenuItem
                  key={branch}
                  onClick={() => setActiveBranch(branch)}
                  className={`cursor-pointer font-mono text-xs ${
                    branch === activeBranch ? "bg-muted font-bold text-olive" : "text-foreground"
                  }`}
                >
                  {branch}
                  {activeRepo && branch === activeRepo.selectedBranch && (
                    <span className="ml-auto text-[9px] uppercase text-muted-foreground">
                      indexed
                    </span>
                  )}
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Right controls: Sync, Theme Toggle, Settings & Explorer toggle */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {/* Sync Repo */}
        <button
          type="button"
          onClick={() => void syncActiveRepo()}
          disabled={!activeRepo || isSyncing || !githubConnected}
          title="Re-index this repository from GitHub"
          aria-label="Refresh repository index"
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw
            className={`size-3.5 ${isSyncing ? "animate-spin text-olive" : "text-muted-foreground"}`}
          />
        </button>

        {/* Theme toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
        >
          {theme === "dark" ? (
            <Sun className="size-4 text-sun" />
          ) : (
            <Moon className="size-4 text-foreground" />
          )}
        </button>

        {/* Settings button */}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="Open workspace settings"
          aria-label="Open workspace settings"
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
        >
          <Settings className="size-4 text-muted-foreground" />
        </button>

        {/* Toggle Explorer panel (desktop) / Drawer (mobile) */}
        <button
          type="button"
          onClick={() => {
            if (window.innerWidth < 1024) {
              setMobileExplorerOpen(true);
            } else {
              toggleExplorer();
            }
          }}
          title="Toggle repository explorer panel"
          aria-label="Toggle repository explorer panel"
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
        >
          <Layers className="size-4 text-muted-foreground" />
        </button>
      </div>

      {/* Indexing progress is announced, not inferred from the spinner */}
      {progress && (
        <span
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute left-1/2 top-[52px] hidden -translate-x-1/2 rounded-full border border-border bg-card px-3 py-1 text-[10px] text-muted-foreground shadow-xs lg:block"
        >
          {humanizeIndexStep(progress.step)} · {progress.percent}%
        </span>
      )}
    </header>
  );
}
