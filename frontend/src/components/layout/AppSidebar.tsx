import React from "react";
import { useAppState } from "@/hooks/useAppState";
import { RepoChatLogo } from "@/components/brand/RepoChatLogo";
import {
  Plus,
  Home,
  MessageSquare,
  Settings,
  Search,
  Trash2,
  ChevronLeft,
  ChevronRight,
  FolderGit2,
  X,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

interface AppSidebarProps {
  isMobileDrawer?: boolean;
}

export function AppSidebar({ isMobileDrawer = false }: AppSidebarProps) {
  const {
    filteredChats,
    activeChatId,
    selectChat,
    createNewChat,
    deleteChat,
    searchQuery,
    setSearchQuery,
    sidebarCollapsed,
    toggleSidebar,
    setSettingsOpen,
    setMobileSidebarOpen,
    activeRepo,
  } = useAppState();

  const handleSelect = (id: string) => {
    selectChat(id);
    if (isMobileDrawer) {
      setMobileSidebarOpen(false);
    }
  };

  const handleNewChat = () => {
    createNewChat();
    if (isMobileDrawer) {
      setMobileSidebarOpen(false);
    }
  };

  return (
    <aside
      className={cn(
        "flex h-full flex-col bg-[#20211F] text-[#B9BAB1] border-r border-[#2F302C] transition-all duration-200 select-none",
        sidebarCollapsed && !isMobileDrawer ? "w-16" : "w-64",
      )}
    >
      {/* Top Header */}
      <div className="flex h-14 items-center justify-between px-3.5 border-b border-[#2F302C]">
        {!sidebarCollapsed || isMobileDrawer ? (
          <Link
            to="/"
            className="flex items-center gap-2 text-[#FFFFFF] hover:opacity-90 transition-opacity"
          >
            <RepoChatLogo />
          </Link>
        ) : (
          <div className="mx-auto">
            <RepoChatLogo iconOnly />
          </div>
        )}

        {/* Desktop collapse toggle or mobile close */}
        {isMobileDrawer ? (
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            aria-label="Close navigation sidebar"
            className="rounded p-1 text-[#B9BAB1] hover:bg-[#2D2E2A] hover:text-[#FFFFFF]"
          >
            <X className="size-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden lg:flex size-7 items-center justify-center rounded text-[#B9BAB1] hover:bg-[#2D2E2A] hover:text-[#FFFFFF]"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="size-4" />
            ) : (
              <ChevronLeft className="size-4" />
            )}
          </button>
        )}
      </div>

      {/* New Chat Button */}
      <div className="p-3">
        <button
          type="button"
          onClick={handleNewChat}
          className={cn(
            "flex w-full items-center justify-center gap-2 rounded-lg bg-[#F2E94E] py-2 text-xs font-bold text-[#191A17] transition-all hover:bg-[#e0d638] active:scale-98 shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember",
            sidebarCollapsed && !isMobileDrawer ? "px-0" : "px-3",
          )}
        >
          <Plus className="size-4 shrink-0 text-[#191A17]" />
          {(!sidebarCollapsed || isMobileDrawer) && <span>New Chat</span>}
        </button>
      </div>

      {/* Main Navigation links */}
      {(!sidebarCollapsed || isMobileDrawer) && (
        <nav className="px-3 pb-2 space-y-0.5 text-xs font-medium" aria-label="Sidebar main">
          <Link
            to="/"
            className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[#B9BAB1] hover:bg-[#2A2B27] hover:text-[#FFFFFF] transition-colors"
          >
            <Home className="size-4 shrink-0" />
            <span>Landing Home</span>
          </Link>

          <button
            type="button"
            onClick={() => {
              // Scroll to active or show all chats
              setSearchQuery("");
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[#B9BAB1] hover:bg-[#2A2B27] hover:text-[#FFFFFF] transition-colors"
          >
            <MessageSquare className="size-4 shrink-0" />
            <span>Chat History</span>
          </button>

          <div className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[#8C8D85]">
            <FolderGit2 className="size-4 shrink-0 text-olive" />
            <span className="truncate">{activeRepo.name}</span>
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[#B9BAB1] hover:bg-[#2A2B27] hover:text-[#FFFFFF] transition-colors"
          >
            <Settings className="size-4 shrink-0" />
            <span>Settings</span>
          </button>
        </nav>
      )}

      {/* Search Input */}
      {(!sidebarCollapsed || isMobileDrawer) && (
        <div className="px-3 py-2 border-t border-[#2F302C]">
          <div className="relative flex items-center">
            <Search className="absolute left-2.5 size-3.5 text-[#66665E]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats…"
              aria-label="Filter conversation list"
              className="w-full rounded-md border border-[#353632] bg-[#191A17] py-1.5 pl-8 pr-2.5 text-xs text-[#F4F0E9] placeholder:text-[#66665E] focus:border-olive focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Recent Chats List */}
      <div className="flex-1 overflow-y-auto px-2 py-2 scrollbar-thin">
        {(!sidebarCollapsed || isMobileDrawer) && (
          <p className="px-2 mb-1.5 text-[10px] font-bold tracking-wider text-[#66665E] uppercase">
            Recent Conversations
          </p>
        )}

        {filteredChats.length === 0 ? (
          (!sidebarCollapsed || isMobileDrawer) && (
            <div className="px-3 py-6 text-center text-xs text-[#66665E]">
              <p>No matching chats found.</p>
              <button
                type="button"
                onClick={handleNewChat}
                className="mt-2 text-[11px] text-[#F2E94E] hover:underline"
              >
                Start a new one
              </button>
            </div>
          )
        ) : (
          <div className="space-y-0.5">
            {filteredChats.map((chat) => {
              const isActive = chat.id === activeChatId;
              const formattedDate = new Date(chat.updatedAt).toLocaleDateString([], {
                month: "short",
                day: "numeric",
              });

              if (sidebarCollapsed && !isMobileDrawer) {
                return (
                  <button
                    key={chat.id}
                    type="button"
                    onClick={() => handleSelect(chat.id)}
                    title={chat.title}
                    className={cn(
                      "flex size-10 items-center justify-center rounded-lg mx-auto transition-colors",
                      isActive
                        ? "bg-[#2F302C] text-[#F2E94E]"
                        : "text-[#B9BAB1] hover:bg-[#2A2B27] hover:text-[#FFFFFF]",
                    )}
                  >
                    <MessageSquare className="size-4" />
                  </button>
                );
              }

              return (
                <div
                  key={chat.id}
                  className={cn(
                    "group relative flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition-colors",
                    isActive
                      ? "bg-[#2F302C] text-[#FFFFFF] font-medium"
                      : "text-[#B9BAB1] hover:bg-[#2A2B27] hover:text-[#FFFFFF]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => handleSelect(chat.id)}
                    className="flex-1 min-w-0 text-left pr-2 focus-visible:outline-none"
                  >
                    <p className="truncate text-xs leading-snug">{chat.title}</p>
                    <p className="text-[10px] text-[#66665E]">{formattedDate}</p>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteChat(chat.id);
                    }}
                    aria-label={`Delete chat: ${chat.title}`}
                    className="opacity-0 group-hover:opacity-100 p-1 text-[#66665E] hover:text-[#E65336] transition-opacity"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* User / Demo Identity Footer */}
      {(!sidebarCollapsed || isMobileDrawer) && (
        <div className="p-3 border-t border-[#2F302C] flex items-center justify-between text-xs text-[#8C8D85]">
          <div className="flex items-center gap-2">
            <span className="size-2 rounded-full bg-[#87913A]" />
            <span className="font-mono text-[11px]">Developer Mode</span>
          </div>
          <span className="text-[10px] text-[#66665E]">v0.1.0</span>
        </div>
      )}
    </aside>
  );
}
