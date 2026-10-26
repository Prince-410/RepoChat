import React, { useState } from "react";
import { useAppState } from "@/hooks/useAppState";
import { CodeBlock } from "@/components/chat/CodeBlock";
import { FileCode2, X, Copy, Check, Info } from "lucide-react";
import { toast } from "sonner";

export function FileViewerModal() {
  const { fileViewerFile, closeFileViewer } = useAppState();
  const [pathCopied, setPathCopied] = useState(false);

  if (!fileViewerFile) return null;

  const handleCopyPath = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(fileViewerFile.path);
        setPathCopied(true);
        toast.success(`Copied "${fileViewerFile.path}" to clipboard`);
        setTimeout(() => setPathCopied(false), 2000);
      }
    } catch {
      toast.error("Failed to copy file path");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-6 animate-in fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-viewer-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") closeFileViewer();
      }}
    >
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-border bg-card shadow-2xl">
        {/* Header */}
        <div className="flex h-14 items-center justify-between border-b border-border px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0 pr-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-olive/10 text-olive">
              <FileCode2 className="size-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="file-viewer-title"
                className="truncate font-mono text-xs sm:text-sm font-bold text-foreground"
              >
                {fileViewerFile.path}
              </h2>
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span>{fileViewerFile.language}</span>
                <span>•</span>
                <span>{fileViewerFile.lineCount} lines</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopyPath}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              {pathCopied ? (
                <>
                  <Check className="size-3 text-olive" />
                  <span className="text-olive">Copied Path</span>
                </>
              ) : (
                <>
                  <Copy className="size-3" />
                  <span>Copy Path</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={closeFileViewer}
              aria-label="Close file detail modal"
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none"
            >
              <X className="size-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 scrollbar-thin">
          {/* Note / Disclaimer banner */}
          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
            <Info className="size-4 text-olive shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-foreground">Sample File Preview</p>
              <p className="mt-0.5">
                {fileViewerFile.description} This extract is simulated for the demo experience.
              </p>
            </div>
          </div>

          {/* Snippet Code block */}
          <CodeBlock
            code={fileViewerFile.snippet}
            language={fileViewerFile.language.toLowerCase()}
            filename={fileViewerFile.path}
          />
        </div>
      </div>
    </div>
  );
}
