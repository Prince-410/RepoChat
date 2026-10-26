import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from "react";
import type { Repository } from "@/types/repository";
import type { Chat, ChatMessage } from "@/types/chat";
import type { FileDetail } from "@/types/file";
import { getRepositories, syncRepository } from "@/services/repositoryService";
import { mockChats } from "@/data/mockChats";
import { getFileDetail } from "@/services/fileService";
import { generateResponse } from "@/services/mockAssistant";
import { toast } from "sonner";

const CHATS_STORAGE_KEY = "repochat_chats_v1";
const THEME_STORAGE_KEY = "repochat_theme_v1";

export interface AppStateContextValue {
  // Repositories
  repositories: Repository[];
  activeRepo: Repository;
  activeBranch: string;
  setActiveRepoById: (id: string) => void;
  setActiveBranch: (branch: string) => void;
  isSyncing: boolean;
  syncActiveRepo: () => Promise<void>;

  // Chats
  chats: Chat[];
  activeChatId: string | null;
  activeChat: Chat | null;
  filteredChats: Chat[];
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  selectChat: (id: string | null) => void;
  createNewChat: (initialQuestion?: string) => string;
  deleteChat: (id: string) => void;
  clearAllChats: () => void;
  sendMessage: (content: string) => Promise<void>;
  isThinking: boolean;

  // File Viewer
  fileViewerFile: FileDetail | null;
  openFileViewer: (filePath: string) => void;
  closeFileViewer: () => void;

  // Layout & UI
  sidebarCollapsed: boolean;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  toggleSidebar: () => void;
  mobileSidebarOpen: boolean;
  setMobileSidebarOpen: (open: boolean) => void;
  explorerOpen: boolean;
  setExplorerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  toggleExplorer: () => void;
  mobileExplorerOpen: boolean;
  setMobileExplorerOpen: (open: boolean) => void;

  // Settings & Dialogs
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  githubDialogOpen: boolean;
  setGithubDialogOpen: (open: boolean) => void;

  // Theme
  theme: "light" | "dark";
  toggleTheme: () => void;
  setTheme: (theme: "light" | "dark") => void;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

export function AppStateProvider({
  children,
  initialChatId,
}: {
  children: React.ReactNode;
  initialChatId?: string;
}) {
  const repositories = useMemo(() => getRepositories(), []);
  const [activeRepoId, setActiveRepoId] = useState<string>(
    () => repositories[0]?.id ?? "repo-nextjs",
  );
  const activeRepo = useMemo(
    () => repositories.find((r) => r.id === activeRepoId) ?? repositories[0]!,
    [repositories, activeRepoId],
  );
  const [activeBranch, setActiveBranch] = useState<string>(() => activeRepo.defaultBranch);

  // Update active branch if active repo changes
  useEffect(() => {
    setActiveBranch(activeRepo.defaultBranch);
  }, [activeRepo]);

  // Load chats from localStorage safely (SSR guarded)
  const [chats, setChats] = useState<Chat[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem(CHATS_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      } catch (err) {
        console.warn("Failed to load chats from localStorage:", err);
      }
    }
    return mockChats;
  });

  // Active chat ID
  const [activeChatId, setActiveChatId] = useState<string | null>(() => {
    if (initialChatId) return initialChatId;
    return chats[0]?.id ?? null;
  });

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) ?? null,
    [chats, activeChatId],
  );

  // Sync chats to localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(CHATS_STORAGE_KEY, JSON.stringify(chats));
      } catch (err) {
        console.warn("Failed to persist chats to localStorage:", err);
      }
    }
  }, [chats]);

  // Theme state
  const [theme, setThemeState] = useState<"light" | "dark">("light");

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = localStorage.getItem(THEME_STORAGE_KEY) as "light" | "dark" | null;
        if (stored === "dark" || stored === "light") {
          setThemeState(stored);
          if (stored === "dark") {
            document.documentElement.classList.add("dark");
          } else {
            document.documentElement.classList.remove("dark");
          }
        } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
          setThemeState("dark");
          document.documentElement.classList.add("dark");
        }
      } catch (e) {
        console.warn(e);
      }
    }
  }, []);

  const setTheme = useCallback((newTheme: "light" | "dark") => {
    setThemeState(newTheme);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, newTheme);
        if (newTheme === "dark") {
          document.documentElement.classList.add("dark");
        } else {
          document.documentElement.classList.remove("dark");
        }
      } catch (e) {
        console.warn(e);
      }
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [theme, setTheme]);

  // UI state
  const [searchQuery, setSearchQuery] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [mobileExplorerOpen, setMobileExplorerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [githubDialogOpen, setGithubDialogOpen] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [fileViewerFile, setFileViewerFile] = useState<FileDetail | null>(null);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => !prev);
  }, []);

  const toggleExplorer = useCallback(() => {
    setExplorerOpen((prev) => !prev);
  }, []);

  const openFileViewer = useCallback(
    (filePath: string) => {
      const detail = getFileDetail(activeRepo.id, filePath);
      if (detail) {
        setFileViewerFile(detail);
      } else {
        // Fallback file detail
        setFileViewerFile({
          path: filePath,
          language: filePath.endsWith(".tsx") || filePath.endsWith(".ts") ? "TypeScript" : "Code",
          description: `Source file located at ${filePath}.`,
          snippet: `// Sample extract for ${filePath}\n// Real-time repository indexing will be activated when backend is connected.\n\nexport default function Module() {\n  return { path: "${filePath}" };\n}`,
          lineCount: 24,
        });
      }
    },
    [activeRepo.id],
  );

  const closeFileViewer = useCallback(() => {
    setFileViewerFile(null);
  }, []);

  const setActiveRepoById = useCallback(
    (id: string) => {
      const found = repositories.find((r) => r.id === id);
      if (found) {
        setActiveRepoId(found.id);
        setActiveBranch(found.defaultBranch);
        toast.info(`Switched to repository ${found.fullName}`);
      }
    },
    [repositories],
  );

  const syncActiveRepo = useCallback(async () => {
    setIsSyncing(true);
    try {
      const res = await syncRepository(activeRepo.id);
      toast.success(res.message, {
        description: `Refreshed indexing context for branch '${activeBranch}' (demo mode).`,
      });
    } catch {
      toast.error("Sync failed");
    } finally {
      setIsSyncing(false);
    }
  }, [activeRepo.id, activeBranch]);

  const selectChat = useCallback((id: string | null) => {
    setActiveChatId(id);
    setMobileSidebarOpen(false);
  }, []);

  const createNewChat = useCallback(
    (initialQuestion?: string): string => {
      const newId = `chat-${Date.now()}`;
      const now = new Date().toISOString();
      const newChat: Chat = {
        id: newId,
        title: initialQuestion
          ? initialQuestion.slice(0, 36) + (initialQuestion.length > 36 ? "…" : "")
          : "New Chat",
        repositoryId: activeRepo.id,
        branch: activeBranch,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };

      setChats((prev) => [newChat, ...prev]);
      setActiveChatId(newId);
      setMobileSidebarOpen(false);

      if (initialQuestion) {
        // Automatically dispatch question
        setTimeout(() => {
          sendMessageDirect(newId, initialQuestion, activeRepo.id, activeBranch);
        }, 80);
      }

      return newId;
    },
    [activeRepo.id, activeBranch],
  );

  const deleteChat = useCallback(
    (id: string) => {
      setChats((prev) => {
        const next = prev.filter((c) => c.id !== id);
        return next;
      });
      if (activeChatId === id) {
        setActiveChatId(null);
      }
      toast.success("Conversation removed");
    },
    [activeChatId],
  );

  const clearAllChats = useCallback(() => {
    setChats([]);
    setActiveChatId(null);
    if (typeof window !== "undefined") {
      localStorage.removeItem(CHATS_STORAGE_KEY);
    }
    toast.success("All conversation history cleared");
  }, []);

  const sendMessageDirect = async (
    chatId: string,
    content: string,
    repoId: string,
    branch: string,
  ) => {
    const userMsgId = `msg-${Date.now()}-u`;
    const userMessage: ChatMessage = {
      id: userMsgId,
      role: "user",
      content,
      timestamp: new Date().toISOString(),
      status: "complete",
    };

    // Append user message immediately & update chat title if it's default
    setChats((prev) =>
      prev.map((c) => {
        if (c.id === chatId) {
          const isDefaultTitle = c.title === "New Chat" || c.messages.length === 0;
          return {
            ...c,
            title: isDefaultTitle
              ? content.slice(0, 36) + (content.length > 36 ? "…" : "")
              : c.title,
            updatedAt: new Date().toISOString(),
            messages: [...c.messages, userMessage],
          };
        }
        return c;
      }),
    );

    setIsThinking(true);

    try {
      const response = await generateResponse(content, repoId, branch);
      const assistantMsgId = `msg-${Date.now()}-a`;
      const assistantMessage: ChatMessage = {
        id: assistantMsgId,
        role: "assistant",
        content: response.content,
        timestamp: new Date().toISOString(),
        fileReferences: response.fileReferences,
        codeBlocks: response.codeBlocks,
        suggestedQuestions: response.suggestedQuestions,
        status: "complete",
      };

      setChats((prev) =>
        prev.map((c) => {
          if (c.id === chatId) {
            return {
              ...c,
              updatedAt: new Date().toISOString(),
              messages: [...c.messages, assistantMessage],
            };
          }
          return c;
        }),
      );
    } catch (err: unknown) {
      if ((err as Error)?.name !== "AbortError") {
        toast.error("Failed to generate assistant response");
      }
    } finally {
      setIsThinking(false);
    }
  };

  const sendMessage = useCallback(
    async (content: string) => {
      if (!content.trim() || isThinking) return;

      let targetChatId = activeChatId;
      if (!targetChatId) {
        targetChatId = createNewChat();
      }

      await sendMessageDirect(targetChatId, content.trim(), activeRepo.id, activeBranch);
    },
    [activeChatId, activeRepo.id, activeBranch, isThinking, createNewChat],
  );

  const filteredChats = useMemo(() => {
    if (!searchQuery.trim()) return chats;
    const q = searchQuery.toLowerCase();
    return chats.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
  }, [chats, searchQuery]);

  const value = useMemo<AppStateContextValue>(
    () => ({
      repositories,
      activeRepo,
      activeBranch,
      setActiveRepoById,
      setActiveBranch,
      isSyncing,
      syncActiveRepo,
      chats,
      activeChatId,
      activeChat,
      filteredChats,
      searchQuery,
      setSearchQuery,
      selectChat,
      createNewChat,
      deleteChat,
      clearAllChats,
      sendMessage,
      isThinking,
      fileViewerFile,
      openFileViewer,
      closeFileViewer,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      mobileSidebarOpen,
      setMobileSidebarOpen,
      explorerOpen,
      setExplorerOpen,
      toggleExplorer,
      mobileExplorerOpen,
      setMobileExplorerOpen,
      settingsOpen,
      setSettingsOpen,
      githubDialogOpen,
      setGithubDialogOpen,
      theme,
      toggleTheme,
      setTheme,
    }),
    [
      repositories,
      activeRepo,
      activeBranch,
      setActiveRepoById,
      setActiveBranch,
      isSyncing,
      syncActiveRepo,
      chats,
      activeChatId,
      activeChat,
      filteredChats,
      searchQuery,
      selectChat,
      createNewChat,
      deleteChat,
      clearAllChats,
      sendMessage,
      isThinking,
      fileViewerFile,
      openFileViewer,
      closeFileViewer,
      sidebarCollapsed,
      toggleSidebar,
      mobileSidebarOpen,
      explorerOpen,
      toggleExplorer,
      mobileExplorerOpen,
      settingsOpen,
      githubDialogOpen,
      theme,
      toggleTheme,
      setTheme,
    ],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState() {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error("useAppState must be used within an AppStateProvider");
  }
  return ctx;
}
