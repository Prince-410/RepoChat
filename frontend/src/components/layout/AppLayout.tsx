import React from "react";
import { useAppState } from "@/hooks/useAppState";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { TopBar } from "@/components/layout/TopBar";
import { MessageList } from "@/components/chat/MessageList";
import { ChatComposer } from "@/components/chat/ChatComposer";
import { RepositoryExplorer } from "@/components/repository/RepositoryExplorer";
import { FileViewerModal } from "@/components/file/FileViewerModal";
import { SettingsDialog } from "@/components/settings/SettingsDialog";

export function AppLayout() {
  const {
    explorerOpen,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    mobileExplorerOpen,
    setMobileExplorerOpen,
  } = useAppState();

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground font-sans">
      {/* 1. Left Sidebar (Desktop) */}
      <div className="hidden md:flex h-full shrink-0">
        <AppSidebar />
      </div>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <div className="relative flex w-72 max-w-[85vw] flex-col shadow-2xl z-10">
            <AppSidebar isMobileDrawer />
          </div>
        </div>
      )}

      {/* 2. Central AI Conversation Workspace */}
      <main className="flex min-w-0 flex-1 flex-col h-full bg-background relative overflow-hidden">
        {/* Top bar */}
        <TopBar />

        {/* Message stream or welcome state */}
        <MessageList />

        {/* Bottom persistent chat composer */}
        <ChatComposer />
      </main>

      {/* 3. Right Repository Explorer (Desktop) */}
      {explorerOpen && (
        <div className="hidden lg:flex w-80 shrink-0 h-full">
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
          <div className="relative flex w-80 max-w-[88vw] flex-col shadow-2xl z-10">
            <RepositoryExplorer isMobileDrawer />
          </div>
        </div>
      )}

      {/* Global Modals: File Viewer & Settings */}
      <FileViewerModal />
      <SettingsDialog />
    </div>
  );
}
