import React, { useState, useRef, useEffect, useCallback } from "react";
import { ArrowUp, CornerDownLeft } from "lucide-react";
import { useAppState } from "@/hooks/useAppState";

export function ChatComposer() {
  const { sendMessage, isThinking, activeRepo } = useAppState();
  const [input, setInput] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const handleSubmit = useCallback(async () => {
    if (!input.trim() || isThinking) return;
    const text = input.trim();
    setInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    await sendMessage(text);
  }, [input, isThinking, sendMessage]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="border-t border-border bg-card/80 backdrop-blur-sm p-3 sm:p-4">
      <div className="mx-auto max-w-4xl">
        <div className="relative flex flex-col rounded-xl border border-border bg-background shadow-xs focus-within:border-olive/70 focus-within:ring-2 focus-within:ring-olive/20 transition-all">
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Ask a question about ${activeRepo.fullName}…`}
            aria-label="Ask a question about the repository"
            disabled={isThinking}
            className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-60 font-sans leading-relaxed max-h-44"
          />

          <div className="flex items-center justify-between px-3 pb-2 pt-1">
            <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-muted-foreground select-none">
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

            <button
              type="button"
              onClick={handleSubmit}
              disabled={!input.trim() || isThinking}
              aria-label="Send message"
              className="inline-flex size-8 items-center justify-center rounded-lg bg-foreground text-background transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember active:scale-95"
            >
              {isThinking ? (
                <span className="size-4 animate-spin rounded-full border-2 border-background border-t-transparent" />
              ) : (
                <ArrowUp className="size-4" />
              )}
            </button>
          </div>
        </div>

        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          Demo mode: deterministic answers with cited mock files for demonstration.
        </p>
      </div>
    </div>
  );
}
