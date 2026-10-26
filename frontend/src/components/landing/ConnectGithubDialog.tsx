import React from "react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { GithubIcon } from "@/components/landing/GithubIcon";
import { Link } from "@tanstack/react-router";
import { X, ArrowRight, ShieldCheck, Sparkles } from "lucide-react";

interface ConnectGithubDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ConnectGithubDialog({ open, onClose }: ConnectGithubDialogProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-github-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="relative flex w-full max-w-md flex-col rounded-2xl border border-border bg-card p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dialog"
          className="absolute right-4 top-4 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="relative mb-3 flex size-14 items-center justify-center rounded-2xl bg-sun/40 p-2.5 ring-1 ring-border">
            <FrogMascot variant="logo" size={36} />
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground mb-2">
            <ShieldCheck className="size-3.5 text-olive" />
            <span>Frontend Preview Phase</span>
          </div>

          <h2
            id="connect-github-title"
            className="text-xl font-bold tracking-tight text-foreground"
          >
            GitHub OAuth Coming Soon
          </h2>

          <p className="mt-2.5 text-xs sm:text-sm text-muted-foreground leading-relaxed">
            Real GitHub authentication, private repo cloning, and vector embeddings will be
            integrated when the backend service connects.
          </p>

          <div className="mt-4 w-full rounded-xl border border-border bg-background p-3.5 text-left text-xs space-y-2">
            <div className="flex items-center gap-2 font-semibold text-foreground">
              <Sparkles className="size-3.5 text-ember" />
              <span>Explore the Interactive Demo Now</span>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              We have loaded realistic sample repositories (<code>vercel/next.js</code>,{" "}
              <code>facebook/react</code>, <code>pallets/flask</code>) so you can test questions,
              explore files, and experience the full UI right now.
            </p>
          </div>

          <div className="mt-6 flex w-full flex-col gap-2">
            <Link
              to="/app"
              onClick={onClose}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-foreground text-sm font-semibold text-background transition-opacity hover:opacity-90 active:scale-98"
            >
              <GithubIcon className="size-4" />
              <span>Launch Demo Workspace</span>
              <ArrowRight className="size-4" />
            </Link>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-border bg-card text-xs font-semibold text-foreground hover:bg-muted"
            >
              Maybe Later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
