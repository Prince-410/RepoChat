import React from "react";
import { AlertTriangle, X } from "lucide-react";
import { useAppState } from "@/hooks/useAppState";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { TopBar } from "@/components/layout/TopBar";
import { MessageList } from "@/components/chat/MessageList";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { RepositoryExplorer } from "@/components/repository/RepositoryExplorer";
import { FileViewerModal } from "@/components/file/FileViewerModal";
import { AccountSwitchNotice } from "@/components/layout/AccountSwitchNotice";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { AddRepositoryDialog } from "@/components/repository/AddRepositoryDialog";
import { ConnectGithubDialog } from "@/components/landing/ConnectGithubDialog";

export function AppLayout() {
  const {
    explorerOpen,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    mobileExplorerOpen,
    setMobileExplorerOpen,
    globalError,
    dismissGlobalError,
    githubDialogOpen,
    setGithubDialogOpen,
    connectUrl,
    oauthConfigured,
    inactiveChat,
  } = useAppState();

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background font-sans text-foreground">
      {/* 1. Left Sidebar (Desktop) */}
      <div className="hidden h-full shrink-0 md:flex">
        <AppSidebar />
      </div>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col shadow-2xl">
            <AppSidebar isMobileDrawer />
          </div>
        </div>
      )}

      {/* 2. Central AI Conversation Workspace */}
      <main className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {/* Top bar */}
        <TopBar />

        {globalError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 border-b border-ember/30 bg-ember/5 px-4 py-2 text-xs text-foreground"
          >
            <span className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-ember" />
              <span>{globalError}</span>
            </span>
            <button
              type="button"
              onClick={dismissGlobalError}
              aria-label="Dismiss error"
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* An inactive account's conversation replaces the stream until the
            user switches accounts. */}
        {inactiveChat ? (
          <AccountSwitchNotice />
        ) : (
          <>
            {/* Message stream or welcome state */}
            <MessageList />

            {/* Bottom persistent chat composer */}
            <ChatComposer />
          </>
        )}
      </main>

      {/* 3. Right Repository Explorer (Desktop) */}
      {explorerOpen && (
        <div className="hidden h-full w-80 shrink-0 lg:flex">
          <RepositoryExplorer />
        </div>
      )}

      {/* Mobile Explorer Drawer / Sheet */}
      {mobileExplorerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end lg:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileExplorerOpen(false)}
          />
          <div className="relative z-10 flex w-80 max-w-[88vw] flex-col shadow-2xl">
            <RepositoryExplorer isMobileDrawer />
          </div>
        </div>
      )}

      {/* Global dialogs */}
      <FileViewerModal />
      <SettingsDialog />
      <AddRepositoryDialog />
      <ConnectGithubDialog
        open={githubDialogOpen}
        onClose={() => setGithubDialogOpen(false)}
        connectUrl={connectUrl}
        configured={oauthConfigured}
      />
    </div>
  );
}
