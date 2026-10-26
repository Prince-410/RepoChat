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
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function TopBar() {
  const {
    repositories,
    activeRepo,
    activeBranch,
    setActiveRepoById,
    setActiveBranch,
    isSyncing,
    syncActiveRepo,
    theme,
    toggleTheme,
    setSettingsOpen,
    setMobileSidebarOpen,
    setMobileExplorerOpen,
    toggleExplorer,
  } = useAppState();

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-border bg-card px-3 sm:px-4">
      {/* Left controls: Mobile menu trigger + Repo/Branch selectors */}
      <div className="flex items-center gap-2">
        {/* Mobile sidebar trigger */}
        <button
          type="button"
          onClick={() => setMobileSidebarOpen(true)}
          aria-label="Open sidebar menu"
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground hover:bg-muted md:hidden"
        >
          <Menu className="size-4" />
        </button>

        {/* Repository selector dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 sm:px-3 text-xs sm:text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              <FolderGit2 className="size-3.5 text-olive shrink-0" />
              <span className="max-w-[120px] sm:max-w-[180px] truncate">{activeRepo.fullName}</span>
              <ChevronDown className="size-3 text-muted-foreground opacity-70 shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56 bg-card border-border">
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Select Demo Repository
            </DropdownMenuLabel>
            <DropdownMenuSeparator className="bg-border" />
            {repositories.map((repo) => (
              <DropdownMenuItem
                key={repo.id}
                onClick={() => setActiveRepoById(repo.id)}
                className={`cursor-pointer text-xs font-medium flex items-center justify-between ${
                  repo.id === activeRepo.id ? "bg-muted font-bold text-ember" : "text-foreground"
                }`}
              >
                <span className="truncate">{repo.fullName}</span>
                <span className="text-[10px] text-muted-foreground">{repo.language}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Branch selector dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-2 sm:px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              <GitBranch className="size-3.5 text-ember shrink-0" />
              <span className="max-w-[80px] sm:max-w-[110px] truncate font-mono text-[11px]">
                {activeBranch}
              </span>
              <ChevronDown className="size-3 text-muted-foreground opacity-70 shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-40 bg-card border-border">
            <DropdownMenuLabel className="text-xs text-muted-foreground font-mono">
              Branches
            </DropdownMenuLabel>
            <DropdownMenuSeparator className="bg-border" />
            {activeRepo.branches.map((b) => (
              <DropdownMenuItem
                key={b}
                onClick={() => setActiveBranch(b)}
                className={`cursor-pointer font-mono text-xs ${
                  b === activeBranch ? "bg-muted font-bold text-olive" : "text-foreground"
                }`}
              >
                {b}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Right controls: Sync, Theme Toggle, Settings & Explorer toggle */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* Sync Repo */}
        <button
          type="button"
          onClick={syncActiveRepo}
          disabled={isSyncing}
          title="Simulate refreshing repository index"
          aria-label="Refresh repository index"
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground transition-colors hover:bg-muted disabled:opacity-60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
        >
          <RefreshCw
            className={`size-3.5 text-muted-foreground ${isSyncing ? "animate-spin text-olive" : ""}`}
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
            // Mobile: toggle mobile drawer; Desktop: toggle right panel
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
    </header>
  );
}
