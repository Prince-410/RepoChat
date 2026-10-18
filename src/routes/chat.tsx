import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Code2, Plus, Home, History, FolderGit2, Settings, MessageSquare, Lightbulb, Github, GitBranch,
  RefreshCw, Check, PanelLeft, PanelRight, Paperclip, SendHorizontal, BookOpen, User, Bot, Search,
} from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AnswerView } from "@/components/repo/Answer";
import { RepoPanel } from "@/components/repo/RepoPanel";
import { authAnswer, chatHistory, initialMessages, repositories, type Message } from "@/lib/mock-data";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/chat")({
  head: () => ({
    meta: [
      { title: "Workspace — RepoChat" },
      { name: "description", content: "Ask questions about your repository and get answers with file references and code snippets." },
      { property: "og:title", content: "Workspace — RepoChat" },
      { property: "og:description", content: "Chat with your codebase, with transparent sources and retrieval confidence." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ChatPage,
});

const nav = [
  { label: "Home", icon: Home },
  { label: "Chat history", icon: History },
  { label: "Repositories", icon: FolderGit2 },
  { label: "Settings", icon: Settings },
];
const suggestions = ["How does user authentication work?", "Explain the project structure", "Where is the main API defined?"];

function SidebarBody({ onNew, onAsk, activeId, setActiveId }: { onNew: () => void; onAsk: (q: string) => void; activeId: string; setActiveId: (s: string) => void }) {
  const [q, setQ] = useState("");
  const list = chatHistory.filter((c) => c.title.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="flex h-full flex-col gap-5 p-4">
      <Link to="/" className="flex items-center gap-3 rounded-lg">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground"><Code2 className="h-5 w-5" aria-hidden /></span>
        <span>
          <span className="block font-bold leading-tight">RepoChat</span>
          <span className="block text-xs text-muted-foreground">Ask your code. Get answers.</span>
        </span>
      </Link>
      <button onClick={onNew} className="flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
        <Plus className="h-4 w-4" aria-hidden /> New chat
      </button>
      <nav aria-label="Main">
        <ul className="space-y-0.5">
          {nav.map((n, i) => (
            <li key={n.label}>
              <a href="#" aria-current={i === 0 ? "page" : undefined} className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm", i === 0 ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground" : "hover:bg-muted")}>
                <n.icon className="h-4 w-4" aria-hidden /> {n.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-labelledby="recent-h" className="min-h-0 flex-1 overflow-y-auto">
        <h2 id="recent-h" className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent chats</h2>
        <label className="relative mb-2 block">
          <span className="sr-only">Search chats</span>
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats…" className="w-full rounded-lg border bg-card py-2 pl-8 pr-3 text-sm placeholder:text-muted-foreground" />
        </label>
        <ul className="space-y-0.5">
          {list.map((c) => (
            <li key={c.id}>
              <button onClick={() => setActiveId(c.id)} aria-current={activeId === c.id ? "true" : undefined} className={cn("flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left", activeId === c.id ? "bg-sidebar-accent" : "hover:bg-muted")}>
                <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-sm">{c.title}</span>
                  <span className="block text-xs text-muted-foreground">{c.date}</span>
                </span>
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="px-2 text-sm text-muted-foreground">No chats match.</li>}
        </ul>
      </section>
      <section aria-labelledby="try-h" className="rounded-xl border bg-card p-3">
        <h2 id="try-h" className="mb-2 flex items-center gap-2 text-sm font-semibold"><Lightbulb className="h-4 w-4 text-warning" aria-hidden /> Try asking</h2>
        <ul className="space-y-1">
          {suggestions.map((s) => (
            <li key={s}><button onClick={() => onAsk(s)} className="w-full rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground">“{s}”</button></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function ChatPage() {
  const [repo, setRepo] = useState<string>(repositories[0]!.name);
  const repoObj = repositories.find((r) => r.name === repo)!;
  const [branch, setBranch] = useState<string>(repoObj.branches[0]!);
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [sync, setSync] = useState<"idle" | "syncing" | "done">("idle");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileNav, setMobileNav] = useState(false);
  const [mobileRepo, setMobileRepo] = useState(false);
  const [activeId, setActiveId] = useState("c1");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, thinking]);

  const send = (text: string) => {
    const t = text.trim();
    if (!t || thinking) return;
    const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    setMessages((m) => [...m, { id: crypto.randomUUID(), role: "user", text: t, time }]);
    setInput("");
    setThinking(true);
    setTimeout(() => {
      setMessages((m) => [...m, { id: crypto.randomUUID(), role: "assistant", answer: authAnswer, time }]);
      setThinking(false);
      inputRef.current?.focus();
    }, 1200);
  };
  const newChat = () => { setMessages([]); setActiveId(""); setMobileNav(false); inputRef.current?.focus(); };
  const ask = (q: string) => { setMobileNav(false); setMobileRepo(false); send(q); };
  const quick = (p: string) => { setMobileRepo(false); setInput(p); inputRef.current?.focus(); };
  const doSync = () => { setSync("syncing"); setTimeout(() => setSync("done"), 1500); };

  const sidebar = <SidebarBody onNew={newChat} onAsk={ask} activeId={activeId} setActiveId={(id) => { setActiveId(id); setMobileNav(false); setMessages(initialMessages); }} />;

  return (
    <div className="flex h-dvh w-full bg-background">
      <a href="#chat-main" className="skip-link rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground">Skip to conversation</a>

      {sidebarOpen && <aside aria-label="Chats" className="hidden w-72 shrink-0 border-r bg-sidebar lg:block">{sidebar}</aside>}
      <Sheet open={mobileNav} onOpenChange={setMobileNav}>
        <SheetContent side="left" className="w-80 bg-sidebar p-0">
          <SheetHeader className="sr-only"><SheetTitle>Navigation and chats</SheetTitle></SheetHeader>
          {sidebar}
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b bg-card/70 px-3 py-2.5 backdrop-blur sm:px-5">
          <IconBtn label="Open navigation" className="lg:hidden" onClick={() => setMobileNav(true)}><PanelLeft className="h-5 w-5" /></IconBtn>
          <IconBtn label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"} className="hidden lg:grid" onClick={() => setSidebarOpen(!sidebarOpen)} pressed={sidebarOpen}><PanelLeft className="h-5 w-5" /></IconBtn>

          <Select value={repo} onValueChange={(v) => { setRepo(v); setBranch(repositories.find((r) => r.name === v)!.branches[0]!); }}>
            <SelectTrigger aria-label="Selected repository" className="h-9 w-auto min-w-0 max-w-[46vw] gap-2 bg-card">
              <Github className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate font-medium"><SelectValue /></span>
            </SelectTrigger>
            <SelectContent>{repositories.map((r) => <SelectItem key={r.name} value={r.name}>{r.owner}/{r.name}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={branch} onValueChange={setBranch}>
            <SelectTrigger aria-label="Selected branch" className="hidden h-9 w-auto gap-2 bg-card sm:flex">
              <GitBranch className="h-4 w-4" aria-hidden /><SelectValue />
            </SelectTrigger>
            <SelectContent>{repoObj.branches.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
          </Select>

          <div className="ml-auto flex items-center gap-2">
            <button onClick={doSync} disabled={sync === "syncing"} className="flex h-9 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted disabled:opacity-70">
              {sync === "done" ? <Check className="h-4 w-4 text-success" aria-hidden /> : <RefreshCw className={cn("h-4 w-4", sync === "syncing" && "animate-spin")} aria-hidden />}
              <span className="hidden sm:inline">{sync === "syncing" ? "Syncing…" : sync === "done" ? "Synced" : "Sync repo"}</span>
              <span className="sr-only sm:hidden">Sync repository</span>
            </button>
            <span role="status" className="sr-only">{sync === "syncing" ? "Syncing repository" : sync === "done" ? "Repository synced" : ""}</span>
            <IconBtn label="Open repository panel" className="xl:hidden" onClick={() => setMobileRepo(true)}><PanelRight className="h-5 w-5" /></IconBtn>
            <span className="grid h-9 w-9 place-items-center rounded-full bg-primary text-sm font-semibold text-primary-foreground" aria-label="Signed in as Prince" role="img">P</span>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <main id="chat-main" className="flex min-w-0 flex-1 flex-col">
            <div className="flex-1 overflow-y-auto">
              <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
                <section className="flex gap-4 rounded-2xl border bg-primary-soft/60 p-5">
                  <span className="hidden h-12 w-12 shrink-0 place-items-center rounded-xl bg-card text-primary sm:grid"><BookOpen className="h-6 w-6" aria-hidden /></span>
                  <div>
                    <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Ask questions about <span className="text-gradient">your codebase</span></h1>
                    <p className="mt-1 text-sm text-muted-foreground">Answers cite the exact files and lines they came from.</p>
                    <p className="mt-3 flex flex-wrap gap-2 text-xs">
                      <ContextChip><Github className="h-3.5 w-3.5" aria-hidden />{repoObj.owner}/{repo}</ContextChip>
                      <ContextChip><GitBranch className="h-3.5 w-3.5" aria-hidden />{branch}</ContextChip>
                      <ContextChip>42 files indexed</ContextChip>
                    </p>
                  </div>
                </section>

                <ol aria-label="Conversation" aria-live="polite" className="space-y-6">
                  {messages.length === 0 && (
                    <li className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">New conversation. Ask anything about <span className="font-medium text-foreground">{repo}</span>.</li>
                  )}
                  {messages.map((m) =>
                    m.role === "user" ? (
                      <li key={m.id} className="flex justify-end">
                        <div className="flex max-w-[85%] items-start gap-3 rounded-2xl bg-primary-soft px-4 py-3">
                          <User className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                          <p className="text-[15px]"><span className="sr-only">You asked: </span>{m.text}</p>
                          <time className="mt-1 shrink-0 text-[11px] text-muted-foreground">{m.time}</time>
                        </div>
                      </li>
                    ) : (
                      <li key={m.id} className="flex gap-3">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary" aria-hidden><Bot className="h-4 w-4" /></span>
                        <article aria-label="Assistant answer" className="min-w-0 flex-1 rounded-2xl border bg-card p-5 shadow-soft">
                          <p className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            Answered from <ContextChip>{repo}</ContextChip> on <ContextChip>{branch}</ContextChip> · {m.answer.sources.length} files
                          </p>
                          <AnswerView answer={m.answer} />
                        </article>
                      </li>
                    ),
                  )}
                  {thinking && (
                    <li className="flex items-center gap-3 text-sm text-muted-foreground" role="status">
                      <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-soft text-primary"><Bot className="h-4 w-4 animate-pulse" aria-hidden /></span>
                      Searching {repo} and composing an answer…
                    </li>
                  )}
                </ol>
                <div ref={endRef} />
              </div>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="border-t bg-background px-4 py-3 sm:px-6">
              <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border bg-card p-2 shadow-soft focus-within:border-primary/50">
                <IconBtn label="Attach file context" type="button"><Paperclip className="h-5 w-5" /></IconBtn>
                <label htmlFor="ask" className="sr-only">Ask a question about your codebase</label>
                <textarea
                  id="ask" ref={inputRef} autoFocus rows={1} value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
                  placeholder="Ask a question about your codebase…"
                  className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-1 py-2 text-[15px] outline-none placeholder:text-muted-foreground focus-visible:outline-none"
                />
                <button type="submit" disabled={!input.trim() || thinking} aria-label="Send question" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                  <SendHorizontal className="h-5 w-5" aria-hidden />
                </button>
              </div>
              <p className="mx-auto mt-1.5 max-w-3xl text-center text-[11px] text-muted-foreground">Enter to send · Shift+Enter for a new line</p>
            </form>
          </main>

          <aside aria-label="Repository" className="hidden w-80 shrink-0 overflow-y-auto border-l p-4 xl:block">
            <RepoPanel onQuickAction={quick} />
          </aside>
        </div>
      </div>

      <Sheet open={mobileRepo} onOpenChange={setMobileRepo}>
        <SheetContent side="right" className="w-[22rem] max-w-full overflow-y-auto p-4">
          <SheetHeader className="mb-2 p-0"><SheetTitle>Repository</SheetTitle></SheetHeader>
          <RepoPanel onQuickAction={quick} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ContextChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-0.5 font-mono text-[11px] text-foreground">{children}</span>;
}

function IconBtn({ label, children, className, pressed, ...rest }: { label: string; children: ReactNode; className?: string; pressed?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} aria-pressed={pressed} className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground", className)} {...rest}>
      <span aria-hidden>{children}</span>
    </button>
  );
}
