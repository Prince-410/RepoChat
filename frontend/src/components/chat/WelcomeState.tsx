import React from "react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { useAppState } from "@/hooks/useAppState";
import { Sparkles, ArrowRight, FolderTree, KeyRound, Network, Database } from "lucide-react";

const SUGGESTIONS = [
  {
    icon: FolderTree,
    label: "How is this project structured?",
    desc: "Explore directory organization, key entry points & packages",
  },
  {
    icon: KeyRound,
    label: "Explain the authentication flow.",
    desc: "Understand session guards, tokens, cookies & middleware",
  },
  {
    icon: Network,
    label: "Where are the API routes defined?",
    desc: "Trace route handlers, methods, and payload structures",
  },
  {
    icon: Database,
    label: "How does data move through the app?",
    desc: "Follow state transitions, server actions & component props",
  },
];

export function WelcomeState() {
  const { sendMessage, activeRepo, activeBranch } = useAppState();

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-8 text-center max-w-2xl mx-auto">
      {/* Frog Mascot in Empty/Welcome State */}
      <FrogMascot variant="empty" size={96} className="mb-2" />

      {/* Repo badge */}
      <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground mb-3">
        <Sparkles className="size-3 text-ember" />
        <span>Connected to</span>
        <span className="font-semibold text-foreground">{activeRepo.fullName}</span>
        <span className="font-mono text-[11px] text-olive">({activeBranch})</span>
      </div>

      <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
        Ask questions about your codebase.
      </h2>
      <p className="mt-2 text-sm sm:text-base text-muted-foreground max-w-lg leading-relaxed">
        Explore files, understand architecture, and find the logic behind your code.
      </p>

      {/* Suggested question cards */}
      <div className="mt-8 grid w-full gap-3 sm:grid-cols-2 text-left">
        {SUGGESTIONS.map((item, index) => {
          const Icon = item.icon;
          return (
            <button
              key={index}
              type="button"
              onClick={() => sendMessage(item.label)}
              className="group flex flex-col justify-between rounded-xl border border-border bg-card p-4 transition-all hover:border-olive/60 hover:bg-surface hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember active:scale-98"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-olive/10 text-olive group-hover:bg-olive group-hover:text-white transition-colors">
                  <Icon className="size-4" />
                </div>
                <ArrowRight className="size-4 text-muted-foreground opacity-40 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100" />
              </div>
              <div className="mt-3">
                <h3 className="text-xs sm:text-sm font-semibold text-foreground group-hover:text-ember transition-colors">
                  {item.label}
                </h3>
                <p className="mt-1 text-[11px] text-muted-foreground leading-normal line-clamp-2">
                  {item.desc}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
