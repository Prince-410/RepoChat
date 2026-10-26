import React, { useEffect, useState } from "react";
import { useAppState } from "@/hooks/useAppState";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import {
  AlertTriangle,
  Check,
  Github as GithubGlyph,
  Info,
  Loader2,
  Moon,
  Plus,
  Sun,
  Trash2,
  X,
} from "lucide-react";

export function SettingsDialog() {
  const {
    settingsOpen,
    setSettingsOpen,
    theme,
    setTheme,
    repositories,
    activeRepo,
    setActiveRepoById,
    clearAllChats,
    githubConnected,
    githubAccounts,
    oauthConfigured,
    switchGithubAccount,
    removeGithubAccount,
    addGithubAccount,
    accountActionPending,
    setGithubDialogOpen,
  } = useAppState();

  const [confirmClear, setConfirmClear] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsOpen) {
      setRemovingId(null);
      setConfirmClear(false);
    }
  }, [settingsOpen]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSettingsOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, setSettingsOpen]);

  if (!settingsOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex animate-in items-center justify-center bg-black/60 p-4 backdrop-blur-xs fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-dialog-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) setSettingsOpen(false);
      }}
    >
      <div className="relative flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-border bg-card shadow-2xl">
        {/* Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-5">
          <h2 id="settings-dialog-title" className="text-sm font-bold text-foreground">
            Settings & Workspace Preferences
          </h2>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label="Close settings"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Content */}
        <div className="space-y-6 overflow-y-auto p-5 text-xs scrollbar-thin">
          {/* Theme Option */}
          <div className="space-y-2">
            <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Appearance
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={`flex items-center justify-center gap-2 rounded-lg border p-3 font-semibold transition-all ${
                  theme === "light"
                    ? "border-olive bg-olive/10 text-foreground ring-1 ring-olive"
                    : "border-border bg-background text-muted-foreground hover:bg-muted"
                }`}
              >
                <Sun className="size-4 text-sun" />
                <span>Warm Cream</span>
                {theme === "light" && <Check className="ml-auto size-3 text-olive" />}
              </button>

              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={`flex items-center justify-center gap-2 rounded-lg border p-3 font-semibold transition-all ${
                  theme === "dark"
                    ? "border-olive bg-olive/10 text-foreground ring-1 ring-olive"
                    : "border-border bg-background text-muted-foreground hover:bg-muted"
                }`}
              >
                <Moon className="size-4 text-foreground" />
                <span>Deep Ink</span>
                {theme === "dark" && <Check className="ml-auto size-3 text-olive" />}
              </button>
            </div>
          </div>

          {/* GitHub accounts */}
          <div className="space-y-2 border-t border-border pt-4">
            <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              GitHub Accounts
            </label>
            {githubConnected && githubAccounts.length > 0 ? (
              <div className="space-y-2">
                <ul className="space-y-2" aria-label="Connected GitHub accounts">
                  {githubAccounts.map((account) => {
                    const isActive = account.active;
                    const isRemoving = removingId === account.id;
                    const isPending = accountActionPending === account.id;
                    return (
                      <li
                        key={account.id}
                        className="space-y-2 rounded-lg border border-border bg-background p-3"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold uppercase ${
                                isActive
                                  ? "bg-olive/20 text-olive"
                                  : "bg-muted text-muted-foreground"
                              }`}
                              aria-hidden="true"
                            >
                              {account.login.slice(0, 1)}
                            </span>
                            <div className="min-w-0">
                              <p className="flex items-center gap-1.5 truncate font-semibold text-foreground">
                                <span className="truncate">@{account.login}</span>
                                {isActive && (
                                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-olive/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-olive">
                                    <Check className="size-2.5" />
                                    Active
                                  </span>
                                )}
                              </p>
                              <p className="truncate text-[11px] text-muted-foreground">
                                {isActive
                                  ? "Repositories and conversations from this account are shown."
                                  : "Hidden while another account is active."}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {!isActive && (
                              <button
                                type="button"
                                onClick={() => void switchGithubAccount(account.id)}
                                disabled={accountActionPending !== null}
                                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {isPending && <Loader2 className="size-3 animate-spin" />}
                                <span>{isPending ? "Switching…" : "Switch"}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setRemovingId(isRemoving ? null : account.id)}
                              disabled={accountActionPending !== null}
                              aria-label={`Remove GitHub account @${account.login}`}
                              title={`Remove @${account.login}`}
                              className="rounded-md border border-transparent p-1.5 text-muted-foreground hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        </div>

                        {isRemoving && (
                          <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5">
                            <p className="flex items-center gap-1.5 font-semibold text-destructive">
                              <AlertTriangle className="size-3.5" />
                              <span>Remove @{account.login}?</span>
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              Every repository and conversation created under this account is
                              permanently deleted. This cannot be undone.
                            </p>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setRemovingId(null);
                                  void removeGithubAccount(account.id);
                                }}
                                className="inline-flex items-center gap-1.5 rounded-md bg-destructive px-2.5 py-1.5 font-bold text-destructive-foreground hover:opacity-90"
                              >
                                {isPending && <Loader2 className="size-3 animate-spin" />}
                                <span>Remove account</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setRemovingId(null)}
                                className="rounded-md border border-border bg-background px-2.5 py-1.5 font-semibold text-foreground hover:bg-muted"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <button
                  type="button"
                  onClick={addGithubAccount}
                  disabled={!oauthConfigured}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="size-3.5" />
                  <span>Add another GitHub account</span>
                </button>
                <p className="text-[11px] text-muted-foreground">
                  Each account keeps its own repositories and conversations. Only the active
                  account's data is visible at a time.
                </p>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-3">
                <div className="flex min-w-0 items-center gap-2">
                  <GithubGlyph className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="font-semibold text-foreground">Not connected</p>
                    <p className="text-[11px] text-muted-foreground">
                      {oauthConfigured
                        ? "Connect GitHub to read repositories you are authorized to access."
                        : "This server has no GitHub OAuth credentials configured."}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    setGithubDialogOpen(true);
                  }}
                  disabled={!oauthConfigured}
                  className="shrink-0 rounded-md bg-foreground px-3 py-1.5 font-semibold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Connect
                </button>
              </div>
            )}
          </div>

          {/* Active Repository Preference */}
          <div className="space-y-2 border-t border-border pt-4">
            <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Active Repository
            </label>
            <select
              value={activeRepo?.id ?? ""}
              onChange={(e) => setActiveRepoById(e.target.value)}
              disabled={repositories.length === 0}
              className="w-full rounded-lg border border-border bg-background p-2.5 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-ember disabled:opacity-60"
            >
              {repositories.length === 0 ? (
                <option value="">No repositories connected</option>
              ) : (
                repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.fullName} ({repo.language ?? "unknown language"})
                  </option>
                ))
              )}
            </select>
            <p className="text-[11px] text-muted-foreground">
              Switching the active repository clears the current conversation context and opens a
              new chat.
            </p>
          </div>

          {/* Clear Conversations History */}
          <div className="space-y-2 border-t border-border pt-4">
            <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Data Management
            </label>
            {!confirmClear ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-3">
                <div>
                  <p className="font-semibold text-foreground">Clear Conversation History</p>
                  <p className="text-[11px] text-muted-foreground">
                    Deletes every saved conversation from your account.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 font-semibold text-destructive transition-colors hover:bg-destructive/20"
                >
                  <Trash2 className="size-3.5" />
                  <span>Clear History</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
                <div className="flex items-center gap-2 font-semibold text-destructive">
                  <AlertTriangle className="size-4" />
                  <span>Delete all saved conversations?</span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  This action cannot be undone. Messages are removed from the server, not just this
                  browser.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      clearAllChats();
                      setConfirmClear(false);
                      setSettingsOpen(false);
                    }}
                    className="rounded-md bg-destructive px-3 py-1.5 font-bold text-destructive-foreground hover:opacity-90"
                  >
                    Yes, Clear Everything
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded-md border border-border bg-background px-3 py-1.5 font-semibold text-foreground hover:bg-muted"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* About Section */}
          <div className="flex items-start gap-3 rounded-lg border border-border bg-surface p-3.5">
            <FrogMascot variant="assistant" size={32} />
            <div className="space-y-1">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-foreground">RepoChat</span>
                <span className="text-[10px] text-muted-foreground">v0.1.0</span>
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Repository Q&A backed by a real index: code is fetched from GitHub with your
                authorization, embedded once, and every answer cites the verified files and lines it
                used.
              </p>
              <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <Info className="size-3" />
                Access tokens are encrypted server-side and never sent to the browser.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
