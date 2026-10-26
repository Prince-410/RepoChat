import React, { useEffect, useRef } from "react";
import { useAppState } from "@/hooks/useAppState";
import { UserMessage } from "@/components/chat/UserMessage";
import { AssistantMessage } from "@/components/chat/AssistantMessage";
import { ThinkingIndicator } from "@/components/chat/ThinkingIndicator";
import { WelcomeState } from "@/components/chat/WelcomeState";

export function MessageList() {
  const { activeChat, isThinking } = useAppState();
  const bottomRef = useRef<HTMLDivElement>(null);

  const messages = activeChat?.messages ?? [];

  // Scroll to bottom when new messages arrive or thinking starts
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, isThinking]);

  if (!activeChat || messages.length === 0) {
    return <WelcomeState />;
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 scrollbar-thin">
      <div className="mx-auto max-w-4xl space-y-4">
        {messages.map((message) => {
          if (message.role === "user") {
            return <UserMessage key={message.id} message={message} />;
          }
          return <AssistantMessage key={message.id} message={message} />;
        })}

        {isThinking && <ThinkingIndicator />}

        <div ref={bottomRef} className="h-4" />
      </div>
    </div>
  );
}
