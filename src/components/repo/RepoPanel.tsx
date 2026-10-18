import { useState } from "react";
import { ChevronRight, File, Folder, FolderOpen, FileSearch, BarChart3, Search, Network, Clock, Code2, Files } from "lucide-react";
import { repoTree, type TreeNode } from "@/lib/mock-data";
import { cn } from "@/lib/utils";

const USED = new Set(["auth.py", "security.py", "user.py"]);

function Node({ node, depth, path }: { node: TreeNode; depth: number; path: string }) {
  const [open, setOpen] = useState(depth < 3);
  const isDir = !!node.children;
  const used = USED.has(node.name);
  if (!isDir)
    return (
      <li role="treeitem" aria-selected={false}>
        <span
          className={cn("flex items-center gap-2 rounded-md py-1 pr-2 text-sm", used && "bg-primary-soft font-medium text-primary")}
          style={{ paddingLeft: depth * 14 + 22 }}
        >
          <File className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{node.name}</span>
          {used && <span className="ml-auto text-[10px] uppercase tracking-wide">used</span>}
        </span>
      </li>
    );
  return (
    <li role="treeitem" aria-expanded={open} aria-selected={false}>
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-sm hover:bg-muted"
        style={{ paddingLeft: depth * 14 }}
        aria-label={`${open ? "Collapse" : "Expand"} folder ${path}`}
      >
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
        {open ? <FolderOpen className="h-4 w-4 shrink-0 text-primary" aria-hidden /> : <Folder className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
        <span className="truncate">{node.name}</span>
      </button>
      {open && (
        <ul role="group">
          {node.children!.map((c) => (
            <Node key={c.name} node={c} depth={depth + 1} path={`${path}/${c.name}`} />
          ))}
        </ul>
      )}
    </li>
  );
}

const actions = [
  { label: "Explain this file", icon: FileSearch, prompt: "Explain app/api/v1/auth.py" },
  { label: "Summarize repository", icon: BarChart3, prompt: "Summarize this repository" },
  { label: "Find similar code", icon: Search, prompt: "Find code similar to the login endpoint" },
  { label: "Show dependencies", icon: Network, prompt: "Show the project's dependencies" },
];

export function RepoPanel({ onQuickAction }: { onQuickAction: (p: string) => void }) {
  return (
    <div className="space-y-5">
      <section aria-labelledby="tree-h" className="rounded-xl border bg-card p-4">
        <h2 id="tree-h" className="mb-3 text-sm font-semibold">Repository structure</h2>
        <ul role="tree" aria-label="Repository files">
          <Node node={repoTree} depth={0} path={repoTree.name} />
        </ul>
      </section>
      <section aria-labelledby="qa-h" className="rounded-xl border bg-card p-4">
        <h2 id="qa-h" className="mb-3 text-sm font-semibold">Quick actions</h2>
        <div className="grid grid-cols-2 gap-2">
          {actions.map((a) => (
            <button
              key={a.label}
              onClick={() => onQuickAction(a.prompt)}
              className="flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium hover:border-primary/40 hover:bg-accent"
            >
              <a.icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              {a.label}
            </button>
          ))}
        </div>
      </section>
      <section aria-labelledby="st-h" className="rounded-xl border bg-card p-4">
        <h2 id="st-h" className="mb-3 text-sm font-semibold">Index details</h2>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          {[
            { k: "Files indexed", v: "42", i: Files },
            { k: "Lines of code", v: "6,231", i: Code2 },
            { k: "Last synced", v: "Oct 17, 2026", i: Clock },
            { k: "Language", v: "Python", i: File },
          ].map((s) => (
            <div key={s.k} className="flex items-start gap-2">
              <s.i className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <div>
                <dt className="text-xs text-muted-foreground">{s.k}</dt>
                <dd className="font-semibold">{s.v}</dd>
              </div>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
