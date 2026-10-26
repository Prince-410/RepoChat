import {
  ChevronDown,
  FileCode2,
  Folder,
  GitBranch,
  Home,
  Plus,
  Settings,
  BookMarked,
  ArrowUp,
} from "lucide-react";
import { FrogMark } from "@/components/mascot/FrogMascot";
import { previewData as d } from "./preview-data";

const navIcons = [Plus, Home, BookMarked, Settings];
const tone: Record<string, string> = {
  key: "text-code-key",
  str: "text-code-str",
  fn: "text-code-fn",
  plain: "",
};

function Sidebar() {
  return (
    <aside className="hidden w-48 shrink-0 border-r border-border p-4 lg:block">
      <div className="flex items-center gap-2 font-extrabold">
        <FrogMark className="size-6" /> RepoChat
      </div>
      <ul className="mt-6 space-y-1 text-sm">
        {d.nav.map((n, i) => {
          const Icon = navIcons[i] ?? Home;
          return (
            <li
              key={n}
              className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 ${i === 0 ? "bg-muted font-semibold" : "text-muted-foreground"}`}
            >
              <Icon className="size-4" strokeWidth={1.75} /> {n}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function Conversation() {
  return (
    <div className="min-w-0 flex-1 p-4 sm:p-6">
      <div className="flex flex-wrap gap-2 text-xs font-medium">
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5">
          {d.repo}
          <ChevronDown className="size-3" />
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5">
          <GitBranch className="size-3" />
          {d.branch}
          <ChevronDown className="size-3" />
        </span>
      </div>
      <div className="mt-6 ml-auto w-fit max-w-[85%] rounded-lg bg-muted px-4 py-2.5 text-sm font-medium">
        {d.question}
      </div>
      <div className="mt-5 flex gap-3">
        <FrogMark className="size-7 shrink-0" />
        <div className="min-w-0 flex-1 text-sm leading-relaxed">
          <p>{d.answer}</p>
          <ul className="mt-4 divide-y divide-border rounded-md border border-border">
            {d.references.map((r) => (
              <li
                key={r.path}
                className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
              >
                <span className="flex items-center gap-2 font-mono">
                  <FileCode2 className="size-3.5 text-olive" />
                  {r.path}
                </span>
                <span className="text-muted-foreground">{r.note}</span>
              </li>
            ))}
          </ul>
          <pre className="mt-4 overflow-x-auto rounded-md border border-border bg-background p-3 font-mono text-[12px] leading-relaxed">
            {d.code.map((line, i) => (
              <div key={i}>
                {line.map(([t, s], j) => (
                  <span key={j} className={tone[t]}>
                    {s}
                  </span>
                ))}
              </div>
            ))}
          </pre>
        </div>
      </div>
      <div
        aria-hidden
        className="mt-6 flex items-center justify-between rounded-md border border-border px-3 py-2.5 text-sm text-muted-foreground"
      >
        Ask about vercel/next.js…
        <span className="grid size-7 place-items-center rounded bg-muted">
          <ArrowUp className="size-3.5" />
        </span>
      </div>
    </div>
  );
}

function RepoTree() {
  return (
    <aside className="hidden w-52 shrink-0 border-l border-border p-4 md:block">
      <p className="text-[11px] font-bold tracking-[0.15em] text-muted-foreground">REPOSITORY</p>
      <ul className="mt-3 space-y-1.5 font-mono text-xs">
        {d.tree.map((f, i) => (
          <li key={i} className="flex items-center gap-1.5" style={{ paddingLeft: f.depth * 14 }}>
            {f.dir ? (
              <Folder className="size-3.5 text-olive" />
            ) : (
              <FileCode2 className="size-3.5 text-muted-foreground" />
            )}
            {f.name}
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function ProductPreview() {
  return (
    <section
      id="preview"
      aria-label="Product preview"
      className="container-page scroll-mt-24 py-16 md:py-24"
    >
      <p className="mb-4 text-center text-xs font-bold tracking-[0.2em] text-muted-foreground">
        PRODUCT PREVIEW
      </p>
      <div
        className="mx-auto max-w-5xl overflow-hidden rounded-lg border border-border bg-surface"
        inert
      >
        <div className="flex items-center gap-1.5 border-b border-border px-4 py-3">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-2.5 rounded-full bg-border" />
          ))}
        </div>
        <div className="flex">
          <Sidebar />
          <Conversation />
          <RepoTree />
        </div>
      </div>
    </section>
  );
}
