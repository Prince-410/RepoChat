import React from "react";
import frogPng from "@/assets/frog.png";
import { cn } from "@/lib/utils";

export type FrogVariant = "logo" | "hero" | "assistant" | "thinking" | "empty";

export interface FrogMascotProps {
  variant?: FrogVariant | undefined;
  className?: string | undefined;
  size?: number | string | undefined;
  eager?: boolean | undefined;
  alt?: string | undefined;
}

/**
 * Coherent Vector & Asset Mascot for RepoChat
 * Character: Olive-green curious frog with amber eyes and friendly intelligent expression.
 * Variants:
 *  - 'hero': Large illustrated frog (using the detailed asset with soft backdrop)
 *  - 'logo': Compact iconic frog face for navigation and sidebar
 *  - 'assistant': Crisp avatar for chat messages
 *  - 'thinking': Animated frog with subtle pulse/pondering expression
 *  - 'empty': Pensive frog for zero-state screens
 */
export function FrogMascot({
  variant = "hero",
  className,
  size,
  eager,
  alt = "RepoChat Frog Mascot",
}: FrogMascotProps) {
  // Hero variant: rich detailed illustration
  if (variant === "hero") {
    return (
      <img
        src={frogPng}
        alt={alt}
        width={1280}
        height={1024}
        loading={eager ? "eager" : "lazy"}
        className={cn("h-auto w-full select-none object-contain drop-shadow-sm", className)}
        draggable={false}
      />
    );
  }

  // Logo variant: clean vector mark designed for 24-40px
  if (variant === "logo") {
    return (
      <svg
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn("size-8 shrink-0 select-none", className)}
        style={size ? { width: size, height: size } : undefined}
        aria-label={alt}
        role="img"
      >
        {/* Rounded head background badge */}
        <rect width="40" height="40" rx="10" fill="#F2E94E" />
        {/* Head silhouette */}
        <ellipse cx="20" cy="24" rx="15" ry="12" fill="#87913A" />
        {/* Eye bulges */}
        <ellipse cx="12" cy="15" rx="6.5" ry="6.5" fill="#87913A" />
        <ellipse cx="28" cy="15" rx="6.5" ry="6.5" fill="#87913A" />
        {/* Eye whites / amber sclera */}
        <circle cx="12" cy="15" r="5" fill="#FFE8A3" />
        <circle cx="28" cy="15" r="5" fill="#FFE8A3" />
        {/* Pupils */}
        <circle cx="13" cy="15" r="2.5" fill="#191A17" />
        <circle cx="27" cy="15" r="2.5" fill="#191A17" />
        {/* Eye highlights */}
        <circle cx="14" cy="14" r="1" fill="#FFFFFF" />
        <circle cx="28" cy="14" r="1" fill="#FFFFFF" />
        {/* Cute blush */}
        <ellipse cx="9" cy="26" rx="2.5" ry="1.5" fill="#E65336" opacity="0.3" />
        <ellipse cx="31" cy="26" rx="2.5" ry="1.5" fill="#E65336" opacity="0.3" />
        {/* Subtle smile */}
        <path
          d="M15 28C17.5 30.5 22.5 30.5 25 28"
          stroke="#191A17"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        {/* Tiny headphones band */}
        <path d="M6 16C6 8 34 8 34 16" stroke="#191A17" strokeWidth="2" strokeLinecap="round" />
        <rect x="4" y="14" width="3" height="6" rx="1.5" fill="#E65336" />
        <rect x="33" y="14" width="3" height="6" rx="1.5" fill="#E65336" />
      </svg>
    );
  }

  // Assistant avatar variant: friendly, crisp face
  if (variant === "assistant") {
    return (
      <div
        className={cn(
          "relative flex size-8 shrink-0 items-center justify-center rounded-lg bg-sun/90 p-1 shadow-sm ring-1 ring-border",
          className,
        )}
        style={size ? { width: size, height: size } : undefined}
      >
        <svg
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="size-full"
          aria-label={alt}
          role="img"
        >
          {/* Frog face */}
          <ellipse cx="16" cy="19" rx="12" ry="10" fill="#87913A" />
          <circle cx="10" cy="12" r="5" fill="#87913A" />
          <circle cx="22" cy="12" r="5" fill="#87913A" />
          {/* Eyes */}
          <circle cx="10" cy="12" r="3.75" fill="#FFF3C4" />
          <circle cx="22" cy="12" r="3.75" fill="#FFF3C4" />
          <circle cx="11" cy="12" r="2" fill="#191A17" />
          <circle cx="21" cy="12" r="2" fill="#191A17" />
          <circle cx="12" cy="11" r="0.75" fill="#FFFFFF" />
          <circle cx="22" cy="11" r="0.75" fill="#FFFFFF" />
          {/* Intelligent spectacles/glasses */}
          <circle cx="10" cy="12" r="5" stroke="#191A17" strokeWidth="1.2" />
          <circle cx="22" cy="12" r="5" stroke="#191A17" strokeWidth="1.2" />
          <line x1="15" y1="12" x2="17" y2="12" stroke="#191A17" strokeWidth="1.2" />
          {/* Smile */}
          <path
            d="M12 23C14 24.8 18 24.8 20 23"
            stroke="#191A17"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </div>
    );
  }

  // Thinking state variant: animated glasses reflection and bobbing antenna/expression
  if (variant === "thinking") {
    return (
      <div
        className={cn(
          "relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-sun/90 p-1 shadow-sm ring-1 ring-border animate-pulse",
          className,
        )}
        style={size ? { width: size, height: size } : undefined}
      >
        <svg
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="size-full"
          aria-label="Frog thinking..."
          role="img"
        >
          <ellipse cx="16" cy="19" rx="12" ry="10" fill="#87913A" />
          <circle cx="10" cy="12" r="5" fill="#87913A" />
          <circle cx="22" cy="12" r="5" fill="#87913A" />
          {/* Eyes looking upwards thoughtfully */}
          <circle cx="10" cy="12" r="3.75" fill="#FFF3C4" />
          <circle cx="22" cy="12" r="3.75" fill="#FFF3C4" />
          <circle cx="10" cy="10.5" r="2" fill="#191A17" />
          <circle cx="22" cy="10.5" r="2" fill="#191A17" />
          <circle cx="11" cy="9.8" r="0.75" fill="#FFFFFF" />
          <circle cx="23" cy="9.8" r="0.75" fill="#FFFFFF" />
          {/* Spectacles */}
          <circle cx="10" cy="12" r="5" stroke="#191A17" strokeWidth="1.2" />
          <circle cx="22" cy="12" r="5" stroke="#191A17" strokeWidth="1.2" />
          <line x1="15" y1="12" x2="17" y2="12" stroke="#191A17" strokeWidth="1.2" />
          {/* Thoughtful mouth (slightly sideways) */}
          <path
            d="M13 23C15 23.5 18 23 20 22.5"
            stroke="#191A17"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </div>
    );
  }

  // Empty state variant: larger friendly frog holding code document
  return (
    <div className={cn("flex flex-col items-center justify-center select-none", className)}>
      <div className="relative mb-3 flex size-24 items-center justify-center rounded-2xl bg-sun/30 p-3 ring-1 ring-border/60">
        <svg
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="size-20"
          aria-label={alt}
          role="img"
        >
          {/* Body */}
          <ellipse cx="32" cy="42" rx="22" ry="18" fill="#87913A" />
          {/* Eyes */}
          <circle cx="20" cy="24" r="10" fill="#87913A" />
          <circle cx="44" cy="24" r="10" fill="#87913A" />
          <circle cx="20" cy="24" r="7.5" fill="#FFE8A3" />
          <circle cx="44" cy="24" r="7.5" fill="#FFE8A3" />
          <circle cx="22" cy="24" r="4" fill="#191A17" />
          <circle cx="42" cy="24" r="4" fill="#191A17" />
          <circle cx="24" cy="22" r="1.5" fill="#FFFFFF" />
          <circle cx="44" cy="22" r="1.5" fill="#FFFFFF" />
          {/* Spectacles */}
          <circle cx="20" cy="24" r="10" stroke="#191A17" strokeWidth="2.2" />
          <circle cx="44" cy="24" r="10" stroke="#191A17" strokeWidth="2.2" />
          <line x1="30" y1="24" x2="34" y2="24" stroke="#191A17" strokeWidth="2.2" />
          {/* Cheerful mouth */}
          <path
            d="M24 44C27.5 48 36.5 48 40 44"
            stroke="#191A17"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          {/* Little laptop below */}
          <rect x="22" y="49" width="20" height="11" rx="2" fill="#191A17" />
          <rect x="24" y="51" width="16" height="7" rx="1" fill="#F4F0E9" />
          <path d="M26 54H34M26 56H31" stroke="#87913A" strokeWidth="1" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
}

/** Backward-compatible export for existing landing page code */
export function FrogMark({ className }: { className?: string | undefined }) {
  return <FrogMascot variant="logo" className={className} />;
}
