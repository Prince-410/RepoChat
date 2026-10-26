import React from "react";
import { FileCode2, ArrowUpRight } from "lucide-react";
import type { FileReference as FileRefType } from "@/types/chat";
import { useAppState } from "@/hooks/useAppState";
import { cn } from "@/lib/utils";

interface FileReferenceProps {
  reference: FileRefType;
  className?: string;
}

export function FileReference({ reference, className }: FileReferenceProps) {
  const { openFileViewer } = useAppState();

  return (
    <button
      type="button"
      onClick={() => openFileViewer(reference.path)}
      className={cn(
        "group flex w-full items-center justify-between rounded-lg border border-border bg-card p-2.5 text-left transition-all hover:border-olive/60 hover:bg-surface hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-olive/10 text-olive group-hover:bg-olive group-hover:text-white transition-colors">
          <FileCode2 className="size-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-mono text-[12px] font-semibold text-foreground">
              {reference.path}
            </span>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {reference.language}
            </span>
          </div>
          {reference.note && (
            <p className="truncate text-[11px] text-muted-foreground">{reference.note}</p>
          )}
        </div>
      </div>
      <ArrowUpRight className="size-4 shrink-0 text-muted-foreground opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" />
    </button>
  );
}
