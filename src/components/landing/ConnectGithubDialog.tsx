import React, { useState } from "react";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { GithubIcon } from "@/components/landing/GithubIcon";
import { X, ArrowRight, ShieldCheck, AlertTriangle } from "lucide-react";

interface ConnectGithubDialogProps {
  open: boolean;
  onClose: () => void;
  /** Server-provided authorize URL. Falls back to the canonical route. */
  connectUrl?: string | null;
  /** False when the server has no GitHub OAuth credentials. */
  configured?: boolean;
}

export function ConnectGithubDialog({
  open,
  onClose,
  connectUrl,
  configured = true,
}: ConnectGithubDialogProps) {
  const [redirecting, setRedirecting] = useState(false);
  if (!open) return null;

  const href = connectUrl ?? "/api/v1/github/connect?returnTo=%2Fapp";

  return (
    <div
      className="fixed inset-0 z-50 flex animate-in items-center justify-center bg-black/60 p-4 backdrop-blur-xs fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-github-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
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

          <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5 text-olive" />
            <span>Secure GitHub connection</span>
          </div>

          <h2
            id="connect-github-title"
            className="text-xl font-bold tracking-tight text-foreground"
          >
            Continue with GitHub
          </h2>

          <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
            Connect your GitHub account to choose repositories you are authorized to access.
            RepoChat exchanges the authorization code on the server and never exposes your access
            token to the browser.
          </p>

          {!configured && (
            <div className="mt-4 flex w-full items-start gap-2 rounded-lg border border-ember/30 bg-ember/5 p-3 text-left text-[11px] text-muted-foreground">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-ember" />
              <span>
                GitHub sign-in is not configured on this server. Ask the administrator to add the
                OAuth app credentials, then try again.
              </span>
            </div>
          )}

          <div className="mt-6 flex w-full flex-col gap-2">
            {configured ? (
              <a
                href={href}
                onClick={(event) => {
                  if (redirecting) event.preventDefault();
                  else setRedirecting(true);
                }}
                aria-disabled={redirecting}
                aria-busy={redirecting}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-foreground text-sm font-semibold text-background transition-opacity hover:opacity-90 active:scale-98 aria-disabled:pointer-events-none aria-disabled:opacity-70"
              >
                <GithubIcon className="size-4" />
                <span>{redirecting ? "Redirecting to GitHub…" : "Continue with GitHub"}</span>
                <ArrowRight className="size-4" />
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg bg-foreground text-sm font-semibold text-background opacity-50"
              >
                <GithubIcon className="size-4" />
                <span>GitHub unavailable</span>
              </button>
            )}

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
