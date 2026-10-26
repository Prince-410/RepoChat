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
  ChevronsUpDown,
  Check,
  Loader2,
  FolderGit2,
  Github as GithubGlyph,
  X,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface AppSidebarProps {
  isMobileDrawer?: boolean;
}

export function AppSidebar({ isMobileDrawer = false }: AppSidebarProps) {
  const {
    filteredChats,
    chatsLoading,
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
    setGithubDialogOpen,
    activeRepo,
    githubConnected,
    githubLogin,
    githubAccounts,
    switchGithubAccount,
    addGithubAccount,
    accountActionPending,
  } = useAppState();

  const expanded = !sidebarCollapsed || isMobileDrawer;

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
      aria-label="Chats"
      className={cn(
        "flex h-full select-none flex-col border-r border-[#2F302C] bg-[#20211F] text-[#B9BAB1] transition-all duration-200",
        sidebarCollapsed && !isMobileDrawer ? "w-16" : "w-64",
      )}
    >
      {/* Top Header */}
      <div className="flex h-14 items-center justify-between border-b border-[#2F302C] px-3.5">
        {expanded ? (
          <Link
            to="/"
            className="flex items-center gap-2 text-[#FFFFFF] transition-opacity hover:opacity-90"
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
            className="hidden size-7 items-center justify-center rounded text-[#B9BAB1] hover:bg-[#2D2E2A] hover:text-[#FFFFFF] lg:flex"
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
            "flex w-full items-center justify-center gap-2 rounded-lg bg-[#F2E94E] py-2 text-xs font-bold text-[#191A17] shadow-xs transition-all hover:bg-[#e0d638] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember active:scale-98",
            sidebarCollapsed && !isMobileDrawer ? "px-0" : "px-3",
          )}
        >
          <Plus className="size-4 shrink-0 text-[#191A17]" />
          {expanded && <span>New Chat</span>}
        </button>
      </div>

      {/* Main Navigation links */}
      {expanded && (
        <nav className="space-y-0.5 px-3 pb-2 text-xs font-medium" aria-label="Main">
          <Link
            to="/"
            className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[#B9BAB1] transition-colors hover:bg-[#2A2B27] hover:text-[#FFFFFF]"
          >
            <Home className="size-4 shrink-0" />
            <span>Landing Home</span>
          </Link>

          <Link
            to="/app"
            onClick={handleNewChat}
            className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[#B9BAB1] transition-colors hover:bg-[#2A2B27] hover:text-[#FFFFFF]"
          >
            <MessageSquare className="size-4 shrink-0" />
            <span>New conversation</span>
          </Link>

          <div className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[#8C8D85]">
            <FolderGit2 className="size-4 shrink-0 text-olive" />
            <span className="truncate">{activeRepo ? activeRepo.name : "No repository"}</span>
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[#B9BAB1] transition-colors hover:bg-[#2A2B27] hover:text-[#FFFFFF]"
          >
            <Settings className="size-4 shrink-0" />
            <span>Settings</span>
          </button>
        </nav>
      )}

      {/* Search Input */}
      {expanded && (
        <div className="border-t border-[#2F302C] px-3 py-2">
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
        {expanded && (
          <p className="mb-1.5 px-2 text-[10px] font-bold uppercase tracking-wider text-[#66665E]">
            Recent Conversations
          </p>
        )}

        {chatsLoading && expanded && (
          <div className="px-3 py-6 text-center text-xs text-[#66665E]">Loading conversations…</div>
        )}

        {!chatsLoading && filteredChats.length === 0 ? (
          expanded && (
            <div className="px-3 py-6 text-center text-xs text-[#66665E]">
              <p>{searchQuery ? "No matching conversations." : "No conversations yet."}</p>
              <button
                type="button"
                onClick={handleNewChat}
                className="mt-2 text-[11px] text-[#F2E94E] hover:underline"
              >
                Ask the first question
              </button>
            </div>
          )
        ) : (
          <ul aria-label="Chat history" className="space-y-0.5">
            {filteredChats.map((chat) => {
              const isActive = chat.id === activeChatId;
              const updated = new Date(chat.updatedAt);
              const formattedDate = Number.isNaN(updated.getTime())
                ? ""
                : updated.toLocaleDateString([], { month: "short", day: "numeric" });

              if (sidebarCollapsed && !isMobileDrawer) {
                return (
                  <li key={chat.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(chat.id)}
                      title={chat.title}
                      className={cn(
                        "mx-auto flex size-10 items-center justify-center rounded-lg transition-colors",
                        isActive
                          ? "bg-[#2F302C] text-[#F2E94E]"
                          : "text-[#B9BAB1] hover:bg-[#2A2B27] hover:text-[#FFFFFF]",
                      )}
                    >
                      <MessageSquare className="size-4" />
                    </button>
                  </li>
                );
              }

              return (
                <li
                  key={chat.id}
                  className={cn(
                    "group relative flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition-colors",
                    isActive
                      ? "bg-[#2F302C] font-medium text-[#FFFFFF]"
                      : "text-[#B9BAB1] hover:bg-[#2A2B27] hover:text-[#FFFFFF]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => handleSelect(chat.id)}
                    className="min-w-0 flex-1 pr-2 text-left focus-visible:outline-none"
                  >
                    <p className="truncate text-xs leading-snug">{chat.title}</p>
                    <p className="text-[10px] text-[#66665E]">
                      {formattedDate}
                      {chat.repositoryId ? "" : " · repository removed"}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteChat(chat.id);
                    }}
                    aria-label={`Delete chat: ${chat.title}`}
                    className="p-1 text-[#66665E] opacity-0 transition-opacity hover:text-[#E65336] group-hover:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* GitHub identity footer */}
      {expanded && (
        <div className="flex items-center justify-between gap-2 border-t border-[#2F302C] p-3 text-xs text-[#8C8D85]">
          {githubConnected ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-2 text-left hover:text-[#FFFFFF]"
                  title="Switch GitHub account"
                >
                  <span className="size-2 shrink-0 rounded-full bg-[#87913A]" />
                  <span className="truncate font-mono text-[11px]">
                    {githubLogin ? `@${githubLogin}` : "GitHub connected"}
                  </span>
                  {githubAccounts.length > 1 && (
                    <span className="shrink-0 rounded-full bg-[#2F302C] px-1.5 py-0.5 text-[9px] font-bold text-[#B9BAB1]">
                      +{githubAccounts.length - 1}
                    </span>
                  )}
                  <ChevronsUpDown className="size-3 shrink-0 opacity-60" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="top"
                align="start"
                className="w-56 border-border bg-card text-foreground"
              >
                <DropdownMenuLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  GitHub accounts
                </DropdownMenuLabel>
                <DropdownMenuSeparator className="bg-border" />
                {githubAccounts.map((account) => {
                  const pending = accountActionPending === account.id;
                  return (
                    <DropdownMenuItem
                      key={account.id}
                      disabled={account.active || accountActionPending !== null}
                      onClick={() => {
                        if (!account.active) void switchGithubAccount(account.id);
                      }}
                      className={cn(
                        "gap-2 text-xs",
                        account.active ? "font-bold text-foreground" : "cursor-pointer",
                      )}
                    >
                      <GithubGlyph className="size-3.5 shrink-0" />
                      <span className="truncate font-mono text-[11px]">@{account.login}</span>
                      {pending ? (
                        <Loader2 className="ml-auto size-3 shrink-0 animate-spin" />
                      ) : account.active ? (
                        <Check className="ml-auto size-3 shrink-0 text-[#87913A]" />
                      ) : null}
                    </DropdownMenuItem>
                  );
                })}
                <DropdownMenuSeparator className="bg-border" />
                <DropdownMenuItem
                  onClick={addGithubAccount}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <Plus className="size-3.5" />
                  <span>Add another account</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setSettingsOpen(true)}
                  className="cursor-pointer gap-2 text-xs"
                >
                  <Settings className="size-3.5" />
                  <span>Manage accounts</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <button
              type="button"
              onClick={() => setGithubDialogOpen(true)}
              className="flex items-center gap-2 text-[#B9BAB1] hover:text-[#FFFFFF]"
            >
              <GithubGlyph className="size-3.5" />
              <span className="font-mono text-[11px]">Connect GitHub</span>
            </button>
          )}
          <span className="shrink-0 text-[10px] text-[#66665E]">v0.1.0</span>
        </div>
      )}
    </aside>
  );
}
