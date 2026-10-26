import React from "react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { cn } from "@/lib/utils";

interface RepoChatLogoProps {
  className?: string;
  iconOnly?: boolean;
  size?: number | string;
}

export function RepoChatLogo({ className, iconOnly = false, size }: RepoChatLogoProps) {
  return (
    <div
      className={cn(
        "inline-flex items-center gap-2.5 select-none font-bold tracking-tight",
        className,
      )}
    >
      <FrogMascot variant="logo" size={size ?? 32} />
      {!iconOnly && (
        <span className="text-lg leading-none font-extrabold tracking-tight">
          Repo<span className="text-ember">Chat</span>
        </span>
      )}
    </div>
  );
}
