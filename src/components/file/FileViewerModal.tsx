import React, { useEffect, useRef, useState } from "react";
import { useAppState } from "@/hooks/useAppState";
import { CodeBlock } from "@/components/chat/CodeBlock";
import { AlertTriangle, Check, Copy, ExternalLink, FileCode2, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { shortCommit } from "@/lib/view-models";

export function FileViewerModal() {
  const {
    fileViewerPath,
    fileViewerFile,
    fileViewerReference,
    fileViewerLoading,
    fileViewerError,
    fileViewerGithubUrl,
    closeFileViewer,
  } = useAppState();
  const [pathCopied, setPathCopied] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const open = fileViewerPath !== null;

  // Escape must work regardless of where focus sits - the citation button that
  // opened the dialog usually keeps it.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeFileViewer();
    };
    document.addEventListener("keydown", onKeyDown);
    closeButtonRef.current?.focus();
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, closeFileViewer]);

  if (!open) return null;

  const handleCopyPath = async () => {
    if (!fileViewerPath) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(fileViewerPath);
        setPathCopied(true);
        toast.success(`Copied "${fileViewerPath}" to clipboard`);
        setTimeout(() => setPathCopied(false), 2000);
      }
    } catch {
      toast.error("Failed to copy file path");
    }
  };

  const focusStart = fileViewerFile?.focusStartLine ?? fileViewerReference?.startLine;
  const focusEnd = fileViewerFile?.focusEndLine ?? fileViewerReference?.endLine;
  const commit = fileViewerFile?.commitSha ?? fileViewerReference?.commitSha ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex animate-in items-center justify-center bg-black/60 p-3 backdrop-blur-xs fade-in sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-viewer-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) closeFileViewer();
      }}
    >
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-border bg-card shadow-2xl">
        {/* Header */}
        <div className="flex h-14 items-center justify-between border-b border-border px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 pr-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-olive/10 text-olive">
              <FileCode2 className="size-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="file-viewer-title"
                className="truncate font-mono text-xs font-bold text-foreground sm:text-sm"
              >
                {fileViewerPath}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                {fileViewerFile ? (
                  <>
                    <span>{fileViewerFile.language}</span>
                    <span>•</span>
                    <span>{fileViewerFile.lineCount.toLocaleString()} lines</span>
                    <span>•</span>
                    <span className="font-mono">{fileViewerFile.branch}</span>
                  </>
                ) : (
                  <span>{fileViewerLoading ? "Loading file…" : "File unavailable"}</span>
                )}
                {focusStart !== undefined && focusEnd !== undefined && (
                  <>
                    <span>•</span>
                    <span className="font-mono text-olive">
                      cited L{focusStart}–L{focusEnd}
                    </span>
                  </>
                )}
                {commit && (
                  <>
                    <span>•</span>
                    <span className="font-mono">{shortCommit(commit)}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {fileViewerGithubUrl && (
              <a
                href={fileViewerGithubUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
              >
                <ExternalLink className="size-3" />
                <span className="hidden sm:inline">View on GitHub</span>
              </a>
            )}
            <button
              type="button"
              onClick={handleCopyPath}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              {pathCopied ? (
                <>
                  <Check className="size-3 text-olive" />
                  <span className="hidden text-olive sm:inline">Copied Path</span>
                </>
              ) : (
                <>
                  <Copy className="size-3" />
                  <span className="hidden sm:inline">Copy Path</span>
                </>
              )}
            </button>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={closeFileViewer}
              aria-label="Close file detail modal"
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              <X className="size-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 scrollbar-thin sm:p-6">
          {fileViewerLoading && (
            <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
              <Loader2 className="size-6 animate-spin text-olive" />
              <p className="text-xs text-muted-foreground">
                Fetching the file at the cited commit…
              </p>
            </div>
          )}

          {!fileViewerLoading && fileViewerError && (
            <div className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-muted-foreground">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div>
                <p className="font-semibold text-foreground">This file could not be loaded</p>
                <p className="mt-0.5">{fileViewerError}</p>
              </div>
            </div>
          )}

          {!fileViewerLoading && !fileViewerError && fileViewerFile && (
            <>
              {fileViewerFile.truncated && (
                <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-ember" />
                  <p>
                    This file is larger than the viewer limit, so only part of it is shown. The
                    GitHub link opens the complete file at the indexed commit.
                  </p>
                </div>
              )}

              <CodeBlock
                code={fileViewerFile.content}
                language={fileViewerFile.language.toLowerCase()}
                filename={fileViewerFile.path}
                highlightStart={focusStart}
                highlightEnd={focusEnd}
              />

              <p className="text-[11px] text-muted-foreground">
                Served from the index at commit{" "}
                <span className="font-mono text-foreground">{shortCommit(commit)}</span> on branch{" "}
                <span className="font-mono text-foreground">{fileViewerFile.branch}</span>.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
