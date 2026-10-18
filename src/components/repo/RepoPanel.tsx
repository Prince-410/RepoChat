"use client";

/**
 * Repository panel: file tree, quick actions, index details.
 *
 * The layout is the original Lovable one. The content is now real: the tree
 * comes from `code_files` (so it shows what was actually indexed), the
 * statistics come from the database, and the quick actions call the backend
 * rather than filling the input box with a canned prompt.
 */

import { useEffect, useMemo, useState } from "react";
import {
  ChevronRight,
  File as FileIcon,
  Folder,
  FolderOpen,
  FileSearch,
  BarChart3,
  Search,
  Network,
  Clock,
  Code2,
  Files,
  Loader2,
  GitCommitHorizontal,
} from "lucide-react";
import type { AskAction, RepositoryStats, TreeNode } from "@/lib/api/types";
import { api, ApiError } from "@/lib/api/client";

import { cn } from "@/lib/utils";

function TreeRow({
  node,
  depth,
  onSelect,
}: {
  node: TreeNode;
  depth: number;
  onSelect: (path: string) => void;
}) {
  const [open, setOpen] = useState(depth < 2);
  const isDir = node.kind === "directory";

  if (!isDir) {
    return (
      <li role="treeitem" aria-selected={false}>
        <button
          onClick={() => onSelect(node.path)}
          className="flex w-full items-center gap-2 rounded-md py-1 pr-2 text-left text-sm hover:bg-muted"
          style={{ paddingLeft: depth * 14 + 22 }}
          aria-label={`Ask about ${node.path}`}
        >
          <FileIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{node.name}</span>
        </button>
      </li>
    );
  }

  return (
    <li role="treeitem" aria-expanded={open} aria-selected={false}>
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-sm hover:bg-muted"
        style={{ paddingLeft: depth * 14 }}
        aria-label={`${open ? "Collapse" : "Expand"} folder ${node.name}`}
      >
        <ChevronRight
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
          aria-hidden
        />
        {open ? (
          <FolderOpen className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        ) : (
          <Folder className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        )}
        <span className="truncate">{node.name}</span>
      </button>
      {open && node.children && node.children.length > 0 && (
        <ul role="group">
          {node.children.map((child) => (
            <TreeRow key={child.path} node={child} depth={depth + 1} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

const ACTIONS: { action: AskAction; label: string; icon: typeof FileSearch }[] = [
  { action: "explain_file", label: "Explain this file", icon: FileSearch },
  { action: "summarize_repository", label: "Summarize repository", icon: BarChart3 },
  { action: "find_similar_code", label: "Find similar code", icon: Search },
  { action: "show_dependencies", label: "Show dependencies", icon: Network },
];

export interface RepoPanelProps {
  repositoryId: string | null;
  /** File the user selected in the tree, used by "Explain this file". */
  selectedPath?: string | undefined;
  onQuickAction: (action: AskAction, target: string | undefined) => void;
  /** Currently running action, so its button can show progress. */
  runningAction?: AskAction | undefined;
}

export function RepoPanel({
  repositoryId,
  selectedPath,
  onQuickAction,
  runningAction,
}: RepoPanelProps) {
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [stats, setStats] = useState<RepositoryStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingTree, setLoadingTree] = useState(false);

  useEffect(() => {
    if (!repositoryId) {
      setTree(null);
      setStats(null);
      return;
    }

    let cancelled = false;
    setLoadingTree(true);
    setError(null);

    // Statistics first: they decide whether a tree is even worth requesting.
    api.repositories
      .stats(repositoryId)
      .then((value) => {
        if (!cancelled) setStats(value);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setStats(null);
        // An unindexed repository is an expected state, not an error banner.
        setError(
          cause instanceof ApiError && cause.code === "REPOSITORY_NOT_INDEXED"
            ? "This repository has not been indexed yet."
            : cause instanceof ApiError
              ? cause.message
              : "Could not read index details.",
        );
      });

    api.repositories
      .tree(repositoryId)
      .then((value) => {
        if (!cancelled) {
          setTree(value.root);
          setLoadingTree(false);
        }
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setLoadingTree(false);
        setTree(null);
        if (!(cause instanceof ApiError && cause.code === "REPOSITORY_NOT_INDEXED")) {
          setError(cause instanceof ApiError ? cause.message : "Could not read the file tree.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [repositoryId]);

  const languages = useMemo(() => stats?.languages?.slice(0, 4) ?? [], [stats]);
  const primaryLanguage = languages[0]?.language ?? "—";
  const indexed = Boolean(stats && stats.files_indexed > 0);

  return (
    <div className="space-y-5">
      <section aria-labelledby="tree-h" className="rounded-xl border bg-card p-4">
        <h2 id="tree-h" className="mb-3 text-sm font-semibold">
          Repository structure
        </h2>
        {!repositoryId ? (
          <p className="text-sm text-muted-foreground">Select a repository to see its files.</p>
        ) : !indexed ? (
          <p className="text-sm text-muted-foreground">
            {loadingTree ? "Loading…" : "Index this repository to browse its files."}
          </p>
        ) : tree ? (
          <ul
            role="tree"
            aria-label="Indexed repository files"
            className="max-h-96 overflow-y-auto"
          >
            <TreeRow
              node={tree}
              depth={0}
              onSelect={(path) => onQuickAction("explain_file", path)}
            />
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No indexed files.</p>
        )}
      </section>

      <section aria-labelledby="qa-h" className="rounded-xl border bg-card p-4">
        <h2 id="qa-h" className="mb-3 text-sm font-semibold">
          Quick actions
        </h2>
        <div className="grid grid-cols-2 gap-2">
          {ACTIONS.map((a) => {
            const needsTarget = a.action === "explain_file";
            const disabled =
              !repositoryId || (needsTarget && !selectedPath) || runningAction !== undefined;
            return (
              <button
                key={a.action}
                onClick={() => onQuickAction(a.action, needsTarget ? selectedPath : undefined)}
                disabled={disabled}
                title={needsTarget && !selectedPath ? "Select a file in the tree first" : undefined}
                className="flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium hover:border-primary/40 hover:bg-accent disabled:opacity-50 disabled:hover:border-current disabled:hover:bg-transparent"
              >
                {runningAction === a.action ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden />
                ) : (
                  <a.icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                )}
                {a.label}
              </button>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="st-h" className="rounded-xl border bg-card p-4">
        <h2 id="st-h" className="mb-3 text-sm font-semibold">
          Index details
        </h2>
        {error ? (
          <p className="text-sm text-muted-foreground">{error}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {[
              { k: "Files indexed", v: formatNumber(stats?.files_indexed ?? 0), i: Files },
              { k: "Lines of code", v: formatNumber(stats?.lines_indexed ?? 0), i: Code2 },
              {
                k: "Last synced",
                v: stats?.last_sync_at ? relativeTime(stats.last_sync_at) : "Never",
                i: Clock,
              },
              { k: "Language", v: primaryLanguage, i: FileIcon },
            ].map((s) => (
              <div key={s.k} className="flex items-start gap-2">
                <s.i className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{s.k}</dt>
                  <dd className="truncate font-semibold">{s.v}</dd>
                </div>
              </div>
            ))}
          </dl>
        )}
        {stats?.indexed_commit_sha && (
          <p className="mt-3 flex items-center gap-1.5 border-t pt-3 text-[11px] text-muted-foreground">
            <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="font-mono">{stats.indexed_commit_sha.slice(0, 8)}</span>
            <span>· answers are pinned to this commit</span>
          </p>
        )}
      </section>
    </div>
  );
}

function formatNumber(value: number): string {
  return value.toLocaleString();
}

function relativeTime(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "Unknown";
  const seconds = Math.round((Date.now() - then) / 1000);
  if (seconds < 60) return "Just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(then).toLocaleDateString();
}
