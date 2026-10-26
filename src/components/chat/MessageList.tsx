import React, { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { useAppState } from "@/hooks/useAppState";
import { UserMessage } from "@/components/chat/UserMessage";
import { AssistantMessage } from "@/components/chat/AssistantMessage";
import { ThinkingIndicator } from "@/components/chat/ThinkingIndicator";
import { WelcomeState } from "@/components/chat/WelcomeState";

export function MessageList() {
  const { activeChat, isThinking, bootstrapping, loadingChatId } = useAppState();
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastChatIdRef = useRef<string | null>(null);
  const lastCountRef = useRef(0);

  const messages = activeChat?.messages ?? [];
  const chatId = activeChat?.id ?? null;

  // Opening a saved conversation lands on the newest message; messages that
  // arrive while it is open slide into view. Scrolling the stream itself (not
  // scrollIntoView) keeps overflow-hidden ancestors such as <main> at scroll 0.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const openedSavedChat =
      lastChatIdRef.current !== chatId || (lastCountRef.current === 0 && messages.length > 1);
    lastChatIdRef.current = chatId;
    lastCountRef.current = messages.length;
    el.scrollTo({ top: el.scrollHeight, behavior: openedSavedChat ? "auto" : "smooth" });
  }, [chatId, messages.length, isThinking]);

  if (bootstrapping) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
        <Loader2 className="size-5 animate-spin text-olive" />
        <p className="text-xs text-muted-foreground">Connecting to your workspace…</p>
      </div>
    );
  }

  if (loadingChatId && messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
        <Loader2 className="size-5 animate-spin text-olive" />
        <p className="text-xs text-muted-foreground">Loading conversation…</p>
      </div>
    );
  }

  if (!activeChat || messages.length === 0) {
    // The welcome card is taller than a short viewport. It needs a scroll
    // container of its own: as a bare flex item it keeps its min-content
    // height and pushes the composer past the bottom edge.
    return (
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <WelcomeState />
      </div>
    );
  }

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-6 scrollbar-thin">
      <div className="mx-auto max-w-4xl space-y-4">
        {messages.map((message) => {
          if (message.role === "user") {
            return <UserMessage key={message.id} message={message} />;
          }
          return <AssistantMessage key={message.id} message={message} />;
        })}

        {isThinking && <ThinkingIndicator />}

        <div className="h-4" />
      </div>
    </div>
  );
}
