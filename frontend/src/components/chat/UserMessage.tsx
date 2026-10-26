import React from "react";
import { User } from "lucide-react";
import type { ChatMessage } from "@/types/chat";

interface UserMessageProps {
  message: ChatMessage;
}

export function UserMessage({ message }: UserMessageProps) {
  const formattedTime = new Date(message.timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="flex justify-end py-2">
      <div className="flex max-w-[85%] sm:max-w-[75%] items-start gap-2.5 flex-row-reverse">
        <div
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background shadow-xs text-xs font-semibold"
        >
          <User className="size-3.5" />
        </div>
        <div className="space-y-1">
          <div className="rounded-2xl rounded-tr-sm bg-foreground px-4 py-2.5 text-sm text-background shadow-xs">
            <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
          </div>
          <p className="text-right text-[10px] text-muted-foreground pr-1">{formattedTime}</p>
        </div>
      </div>
    </div>
  );
}
