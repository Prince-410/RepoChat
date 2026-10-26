import React from "react";
import type { Repository } from "@/types/repository";
import { Files, Code2, Calendar, GitCommit, Layers } from "lucide-react";
import { repositoryStatusLabel, shortCommit } from "@/lib/view-models";
import { cn } from "@/lib/utils";

interface RepositoryStatsProps {
  repository: Repository;
}

const STATUS_TONE: Record<Repository["status"], string> = {
  ready: "bg-olive/15 text-olive",
  indexing: "bg-sun/40 text-foreground",
  queued: "bg-sun/40 text-foreground",
  stale: "bg-ember/10 text-ember",
  failed: "bg-destructive/10 text-destructive",
  not_indexed: "bg-muted text-muted-foreground",
};

export function RepositoryStats({ repository }: RepositoryStatsProps) {
  const formattedLines = repository.lineCount.toLocaleString();
  const formattedFiles = repository.fileCount.toLocaleString();
  const formattedChunks = repository.chunkCount.toLocaleString();

  const updatedAt = repository.updatedAt ? new Date(repository.updatedAt) : null;
  const updatedDate =
    updatedAt && !Number.isNaN(updatedAt.getTime())
      ? updatedAt.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })
      : "Not yet";

  return (
    <div className="space-y-2 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
          Repository Stats
        </p>
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-[10px] font-semibold",
            STATUS_TONE[repository.status],
          )}
        >
          {repositoryStatusLabel(repository.status)}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg border border-border bg-card p-2.5">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Files className="size-3.5 text-olive" />
            <span className="text-[11px]">Files</span>
          </div>
          <p className="mt-1 font-mono font-bold text-foreground">{formattedFiles}</p>
        </div>

        <div className="rounded-lg border border-border bg-card p-2.5">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Code2 className="size-3.5 text-ember" />
            <span className="text-[11px]">Lines</span>
          </div>
          <p className="mt-1 font-mono font-bold text-foreground">{formattedLines}</p>
        </div>

        <div className="rounded-lg border border-border bg-card p-2.5">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Layers className="size-3.5 text-sun" />
            <span className="text-[11px]">Chunks</span>
          </div>
          <p className="mt-1 font-mono font-bold text-foreground">{formattedChunks}</p>
        </div>

        <div className="rounded-lg border border-border bg-card p-2.5">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Calendar className="size-3.5 text-muted-foreground" />
            <span className="text-[11px]">Indexed</span>
          </div>
          <p className="mt-1 truncate text-[11px] font-medium text-foreground">{updatedDate}</p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <GitCommit className="size-3.5 text-olive" />
          <span>Commit</span>
        </span>
        <span className="font-mono text-foreground">
          {repository.indexedCommitSha ? shortCommit(repository.indexedCommitSha) : "—"}
        </span>
      </div>
    </div>
  );
}
