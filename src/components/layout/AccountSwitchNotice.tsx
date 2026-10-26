import React from "react";
import { useAppState } from "@/hooks/useAppState";
import { GithubIcon } from "@/components/landing/GithubIcon";
import { ArrowRight, Loader2, MessageSquarePlus } from "lucide-react";

/**
 * Shown when a direct link opens a conversation that belongs to another
 * connected account. The conversation is not hidden or deleted; it is one
 * account switch away, so the page offers that instead of a 404.
 */
export function AccountSwitchNotice() {
  const { inactiveChat, switchToInactiveChatAccount, dismissInactiveChat, accountActionPending } =
    useAppState();

  if (!inactiveChat) return null;

  const login = inactiveChat.connectionLogin;
  const canSwitch = Boolean(inactiveChat.connectionId);
  const pending = accountActionPending === inactiveChat.connectionId;

  return (
    <div className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 text-center shadow-xs">
        <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-sun/40 ring-1 ring-border">
          <GithubIcon className="size-6" />
        </div>

        <h2 className="text-lg font-bold tracking-tight text-foreground">
          This conversation belongs to another account
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          <span className="font-semibold text-foreground">&ldquo;{inactiveChat.title}&rdquo;</span>{" "}
          was created while{" "}
          <span className="font-mono text-xs font-semibold text-foreground">
            {login ? `@${login}` : "another account"}
          </span>{" "}
          was active. Switch to that account to read it. Nothing from your current account is
          deleted.
        </p>

        <div className="mt-5 flex flex-col items-center justify-center gap-2 sm:flex-row">
          {canSwitch && (
            <button
              type="button"
              onClick={() => void switchToInactiveChatAccount()}
              disabled={accountActionPending !== null}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-foreground px-4 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <GithubIcon className="size-4" />
              )}
              <span>{pending ? "Switching…" : `Switch to ${login ? `@${login}` : "account"}`}</span>
              {!pending && <ArrowRight className="size-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={dismissInactiveChat}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <MessageSquarePlus className="size-4" />
            <span>Start a new chat</span>
          </button>
        </div>
      </div>
    </div>
  );
}
