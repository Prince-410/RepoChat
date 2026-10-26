import React from "react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { useAppState } from "@/hooks/useAppState";

export function ThinkingIndicator() {
  const { thinkingDetail } = useAppState();

  return (
    <div className="flex animate-in items-start gap-3 py-2 fade-in-0 duration-200">
      <FrogMascot variant="thinking" size={32} />
      <div className="rounded-xl rounded-tl-sm border border-border bg-card px-4 py-3 shadow-xs">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            The frog is reading the code
          </span>
          <span className="flex items-center gap-1">
            <span className="size-1.5 animate-bounce rounded-full bg-olive [animation-delay:-0.3s]" />
            <span className="size-1.5 animate-bounce rounded-full bg-olive [animation-delay:-0.15s]" />
            <span className="size-1.5 animate-bounce rounded-full bg-olive" />
          </span>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {thinkingDetail ?? "Searching the indexed code and verifying citations…"}
        </p>
      </div>
    </div>
  );
}
