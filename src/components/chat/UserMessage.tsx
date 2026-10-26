import React from "react";
import { User } from "lucide-react";
import type { ChatMessage } from "@/types/chat";

interface UserMessageProps {
  message: ChatMessage;
}

export function UserMessage({ message }: UserMessageProps) {
  const sentAt = new Date(message.timestamp);
  const formattedTime = Number.isNaN(sentAt.getTime())
    ? ""
    : sentAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return (
    <div className="flex animate-in justify-end py-2 fade-in-0 slide-in-from-bottom-1 duration-300">
      <div className="flex max-w-[85%] flex-row-reverse items-start gap-2.5 sm:max-w-[75%]">
        <div
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background shadow-xs"
        >
          <User className="size-3.5" />
        </div>
        <div className="space-y-1">
          <div className="rounded-2xl rounded-tr-sm bg-foreground px-4 py-2.5 text-sm text-background shadow-xs">
            <span className="sr-only">You asked: </span>
            <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
          </div>
          {formattedTime && (
            <p className="pr-1 text-right text-[10px] text-muted-foreground">{formattedTime}</p>
          )}
        </div>
      </div>
    </div>
  );
}
