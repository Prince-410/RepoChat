import React, { useState } from "react";
import { useAppState } from "@/hooks/useAppState";
import { FrogMascot } from "@/components/mascot/FrogMascot";
import { Sun, Moon, Trash2, X, Info, Check, AlertTriangle } from "lucide-react";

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
  } = useAppState();

  const [confirmClear, setConfirmClear] = useState(false);

  if (!settingsOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-dialog-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") setSettingsOpen(false);
      }}
    >
      <div className="relative flex w-full max-w-lg flex-col rounded-xl border border-border bg-card shadow-2xl">
        {/* Header */}
        <div className="flex h-14 items-center justify-between border-b border-border px-5">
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
        <div className="p-5 space-y-6 text-xs">
          {/* Theme Option */}
          <div className="space-y-2">
            <label className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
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
                <span>Warm Cream (Light)</span>
                {theme === "light" && <Check className="size-3 text-olive ml-auto" />}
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
                <span>Deep Ink (Dark)</span>
                {theme === "dark" && <Check className="size-3 text-olive ml-auto" />}
              </button>
            </div>
          </div>

          {/* Active Repository Preference */}
          <div className="space-y-2">
            <label className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
              Active Repository
            </label>
            <select
              value={activeRepo.id}
              onChange={(e) => setActiveRepoById(e.target.value)}
              className="w-full rounded-lg border border-border bg-background p-2.5 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-ember"
            >
              {repositories.map((repo) => (
                <option key={repo.id} value={repo.id}>
                  {repo.fullName} ({repo.language})
                </option>
              ))}
            </select>
            <p className="text-[11px] text-muted-foreground">
              Switches the current active codebase context, symbols, and demo answers.
            </p>
          </div>

          {/* Clear Conversations History */}
          <div className="space-y-2 border-t border-border pt-4">
            <label className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
              Data Management
            </label>
            {!confirmClear ? (
              <div className="flex items-center justify-between rounded-lg border border-border bg-background p-3">
                <div>
                  <p className="font-semibold text-foreground">Clear Conversation History</p>
                  <p className="text-[11px] text-muted-foreground">
                    Removes all stored chats from browser local storage.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 font-semibold text-destructive hover:bg-destructive/20 transition-colors"
                >
                  <Trash2 className="size-3.5" />
                  <span>Clear History</span>
                </button>
              </div>
            ) : (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 space-y-2">
                <div className="flex items-center gap-2 text-destructive font-semibold">
                  <AlertTriangle className="size-4" />
                  <span>Are you sure you want to reset all chats?</span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  This action cannot be undone. Stored local mock chats will be permanently removed.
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
                <span className="text-[10px] text-muted-foreground">
                  v0.1.0 • Frontend Prototype
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                An intelligent, frog-branded codebase Q&A system. This release demonstrates pure
                frontend deterministic mock data, responsive layout architecture, and local
                persistence.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
