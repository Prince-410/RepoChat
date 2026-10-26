import React, { useState, useRef, useEffect, useCallback } from "react";
import { ArrowUp, Square, CornerDownLeft, FileCode2, FolderGit2, X } from "lucide-react";
import { useAppState } from "@/hooks/useAppState";
import { shortCommit } from "@/lib/view-models";
import {
  composeQuestion,
  hasRepoPathDrag,
  pathScopeFor,
  readRepoPathDrag,
  type RepoPathDrag,
} from "@/lib/repo-drag";
import { cn } from "@/lib/utils";

export function ChatComposer() {
  const {
    sendMessage,
    stopStreaming,
    isThinking,
    thinkingDetail,
    blockedReason,
    canAsk,
    activeRepo,
  } = useAppState();
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<RepoPathDrag | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  // A path from another repository would be meaningless here.
  const activeRepoId = activeRepo?.id ?? null;
  useEffect(() => {
    setAttachment(null);
  }, [activeRepoId]);

  const handleDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    if (!hasRepoPathDrag(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!hasRepoPathDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (dragDepthRef.current === 0) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragOver(false);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    const dropped = readRepoPathDrag(event.dataTransfer);
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (!hasRepoPathDrag(event.dataTransfer)) return;
    event.preventDefault();
    if (!dropped) return;
    setAttachment(dropped);
    textareaRef.current?.focus();
  };

  // A drag can end anywhere in the window, so clear the highlight even when
  // the drop never reaches the composer.
  useEffect(() => {
    if (!isDragOver) return;
    const reset = () => {
      dragDepthRef.current = 0;
      setIsDragOver(false);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, [isDragOver]);

  const submit = useCallback(async () => {
    const text = input.trim();
    if ((!text && !attachment) || isThinking || !canAsk) return;
    const question = attachment ? composeQuestion(attachment, text) : text;
    const pathScope = attachment ? pathScopeFor(attachment) : undefined;
    setInput("");
    setAttachment(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    await sendMessage(question, pathScope);
  }, [input, attachment, isThinking, canAsk, sendMessage]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  const hint = isThinking
    ? (thinkingDetail ?? "Searching the indexed code and verifying citations…")
    : (blockedReason ??
      (attachment
        ? `Ask about ${attachment.path}, or press Enter for an overview.`
        : activeRepo
          ? `Answers cite ${activeRepo.fullName} at commit ${shortCommit(activeRepo.indexedCommitSha) || "the index"}.`
          : "Connect GitHub and choose a repository to ask questions."));

  const canSubmit = (input.trim().length > 0 || attachment !== null) && canAsk;

  return (
    <div className="mt-auto shrink-0 border-t border-border bg-card/80 p-3 backdrop-blur-sm sm:p-4">
      <form onSubmit={handleSubmit} className="mx-auto max-w-4xl">
        <div
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={cn(
            "relative flex flex-col rounded-xl border bg-background shadow-xs transition-all focus-within:ring-2 focus-within:ring-olive/20",
            isDragOver
              ? "border-olive ring-2 ring-olive/30"
              : "border-border focus-within:border-olive/70",
          )}
        >
          {isDragOver && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-olive bg-background/90 px-4 text-center">
              <span className="text-xs font-semibold text-olive">Drop to ask about this path</span>
              <span className="text-[10px] text-muted-foreground">
                The file or folder is attached to your next question.
              </span>
            </div>
          )}

          {attachment && (
            <div className="flex items-center px-3 pt-2.5">
              <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-olive/30 bg-olive/10 py-1 pl-2 pr-1 text-[11px] font-medium text-olive">
                {attachment.kind === "directory" ? (
                  <FolderGit2 className="size-3 shrink-0" aria-hidden />
                ) : (
                  <FileCode2 className="size-3 shrink-0" aria-hidden />
                )}
                <span className="truncate font-mono" title={attachment.path}>
                  {attachment.path}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  aria-label={`Remove ${attachment.path} from the question`}
                  className="ml-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-olive/80 transition-colors hover:bg-olive/20 hover:text-olive focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
                >
                  <X className="size-3" />
                </button>
              </span>
            </div>
          )}

          <textarea
            ref={textareaRef}
            id="ask"
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              attachment
                ? `Ask about ${attachment.path}…`
                : activeRepo
                  ? `Ask a question about ${activeRepo.fullName}…`
                  : "Ask a question about your indexed repository…"
            }
            aria-label="Ask a question about the repository"
            className={cn(
              "max-h-44 w-full resize-none bg-transparent px-4 pb-2 font-sans text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none",
              attachment ? "pt-2" : "pt-3.5",
            )}
          />

          <div className="flex items-center justify-between px-3 pb-2 pt-1">
            <span className="hidden select-none items-center gap-1 text-[11px] text-muted-foreground sm:inline-flex">
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                Enter
              </kbd>
              <span>to send</span>
              <span className="mx-1">•</span>
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                Shift + Enter
              </kbd>
              <span>for newline</span>
            </span>
            <div className="sm:hidden" />

            {isThinking ? (
              <button
                type="button"
                onClick={stopStreaming}
                aria-label="Stop generating"
                className="inline-flex size-8 items-center justify-center rounded-lg bg-ember text-white transition-all hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember active:scale-95"
              >
                <Square className="size-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSubmit}
                aria-label="Send question"
                className="inline-flex size-8 items-center justify-center rounded-lg bg-foreground text-background transition-all hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ArrowUp className="size-4" />
              </button>
            )}
          </div>
        </div>

        <p className="mt-2 flex items-center justify-center gap-1 text-center text-[11px] text-muted-foreground">
          {!isThinking && !blockedReason && (
            <CornerDownLeft className="size-3 shrink-0 text-olive" aria-hidden />
          )}
          <span>{hint}</span>
        </p>
      </form>
    </div>
  );
}
