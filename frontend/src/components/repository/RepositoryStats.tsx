import React from "react";
import type { Repository } from "@/types/repository";
import { Files, Code2, Calendar, GitCommit } from "lucide-react";

interface RepositoryStatsProps {
  repository: Repository;
}

export function RepositoryStats({ repository }: RepositoryStatsProps) {
  const formattedLines = repository.lineCount.toLocaleString();
  const formattedFiles = repository.fileCount.toLocaleString();
  const updatedDate = new Date(repository.updatedAt).toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  return (
    <div className="space-y-2 border-t border-border pt-4">
      <p className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
        Repository Stats
      </p>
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
          <p className="mt-1 font-mono font-bold text-foreground">~{formattedLines}</p>
        </div>

        <div className="rounded-lg border border-border bg-card p-2.5">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <GitCommit className="size-3.5 text-sun" />
            <span className="text-[11px]">Language</span>
          </div>
          <p className="mt-1 font-semibold text-foreground">{repository.language}</p>
        </div>

        <div className="rounded-lg border border-border bg-card p-2.5">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Calendar className="size-3.5 text-muted-foreground" />
            <span className="text-[11px]">Updated</span>
          </div>
          <p className="mt-1 text-[11px] font-medium text-foreground truncate">{updatedDate}</p>
        </div>
      </div>
    </div>
  );
}
