import React from "react";
import { useAppState } from "@/hooks/useAppState";
import { RepositoryTree } from "@/components/repository/RepositoryTree";
import { RepositoryStats } from "@/components/repository/RepositoryStats";
import { FileQuestion, BookOpenText, SearchCode, Boxes, X, FolderGit2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface RepositoryExplorerProps {
  className?: string;
  isMobileDrawer?: boolean;
}

export function RepositoryExplorer({ className, isMobileDrawer = false }: RepositoryExplorerProps) {
  const { activeRepo, activeBranch, sendMessage, setMobileExplorerOpen } = useAppState();

  const handleQuickAction = (actionPrompt: string) => {
    sendMessage(actionPrompt);
    if (isMobileDrawer) {
      setMobileExplorerOpen(false);
    }
  };

  return (
    <aside
      className={cn(
        "flex h-full flex-col border-l border-border bg-card text-card-foreground",
        className,
      )}
    >
      {/* Header */}
      <div className="flex h-14 items-center justify-between border-b border-border px-4">
        <div className="flex items-center gap-2">
          <FolderGit2 className="size-4 text-olive" />
          <h2 className="text-xs font-bold tracking-wider text-muted-foreground uppercase">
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
      <div className="flex-1 overflow-y-auto p-4 space-y-6 scrollbar-thin">
        {/* Quick Actions */}
        <div className="space-y-2">
          <p className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
            Quick Actions
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => handleQuickAction(`Summarize repository ${activeRepo.fullName}`)}
              className="group flex flex-col rounded-lg border border-border bg-background p-2 text-left transition-colors hover:border-olive hover:bg-muted text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              <BookOpenText className="size-3.5 text-olive mb-1" />
              <span className="font-semibold text-[11px] text-foreground">Summarize</span>
              <span className="text-[10px] text-muted-foreground">High-level tour</span>
            </button>

            <button
              type="button"
              onClick={() => handleQuickAction(`Explain the project structure and primary files`)}
              className="group flex flex-col rounded-lg border border-border bg-background p-2 text-left transition-colors hover:border-olive hover:bg-muted text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              <FileQuestion className="size-3.5 text-ember mb-1" />
              <span className="font-semibold text-[11px] text-foreground">Structure</span>
              <span className="text-[10px] text-muted-foreground">Key modules</span>
            </button>

            <button
              type="button"
              onClick={() => handleQuickAction(`Show dependencies and package setup for this repo`)}
              className="group flex flex-col rounded-lg border border-border bg-background p-2 text-left transition-colors hover:border-olive hover:bg-muted text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              <Boxes className="size-3.5 text-sun mb-1" />
              <span className="font-semibold text-[11px] text-foreground">Dependencies</span>
              <span className="text-[10px] text-muted-foreground">Libraries & tools</span>
            </button>

            <button
              type="button"
              onClick={() =>
                handleQuickAction(
                  `Find similar code and common design patterns in ${activeRepo.name}`,
                )
              }
              className="group flex flex-col rounded-lg border border-border bg-background p-2 text-left transition-colors hover:border-olive hover:bg-muted text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              <SearchCode className="size-3.5 text-olive mb-1" />
              <span className="font-semibold text-[11px] text-foreground">Patterns</span>
              <span className="text-[10px] text-muted-foreground">Code paradigms</span>
            </button>
          </div>
        </div>

        {/* File Tree */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
              Files ({activeBranch})
            </p>
            <span className="text-[10px] text-muted-foreground">Click file to view</span>
          </div>
          <div className="rounded-lg border border-border bg-background p-2">
            <RepositoryTree nodes={activeRepo.fileTree} />
          </div>
        </div>

        {/* Repository Stats */}
        <RepositoryStats repository={activeRepo} />
      </div>
    </aside>
  );
}
