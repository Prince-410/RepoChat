import React, { useState } from "react";
import {
  Folder,
  FolderOpen,
  FileCode2,
  FileText,
  ChevronRight,
  ChevronDown,
  GripVertical,
} from "lucide-react";
import type { FileTreeNode } from "@/types/repository";
import { useAppState } from "@/hooks/useAppState";
import { setRepoPathDrag } from "@/lib/repo-drag";
import { cn } from "@/lib/utils";

interface RepositoryTreeProps {
  nodes: FileTreeNode[];
  className?: string;
}

export function RepositoryTree({ nodes, className }: RepositoryTreeProps) {
  return (
    <ul className={cn("space-y-0.5 text-xs font-mono", className)} role="tree">
      {nodes.map((node) => (
        <TreeNodeItem key={node.path} node={node} depth={0} />
      ))}
    </ul>
  );
}

function TreeNodeItem({ node, depth }: { node: FileTreeNode; depth: number }) {
  const { openFileViewer } = useAppState();
  // Open top-level folders by default
  const [isOpen, setIsOpen] = useState(depth === 0);

  const isDir = node.type === "directory";

  const handleClick = () => {
    if (isDir) {
      setIsOpen((prev) => !prev);
    } else {
      openFileViewer(node.path);
    }
  };

  const handleDragStart = (event: React.DragEvent<HTMLButtonElement>) => {
    setRepoPathDrag(event.dataTransfer, node);
  };

  const dragHint = `Click to open · Drag into the chat to ask about this ${
    isDir ? "folder" : "file"
  }`;

  const getFileIcon = (name: string) => {
    if (
      name.endsWith(".ts") ||
      name.endsWith(".tsx") ||
      name.endsWith(".js") ||
      name.endsWith(".py")
    ) {
      return <FileCode2 className="size-3.5 text-olive shrink-0" />;
    }
    return <FileText className="size-3.5 text-muted-foreground shrink-0" />;
  };

  return (
    <li role="treeitem" aria-expanded={isDir ? isOpen : undefined}>
      <button
        type="button"
        draggable
        onDragStart={handleDragStart}
        onClick={handleClick}
        style={{ paddingLeft: `${depth * 12 + 6}px` }}
        title={dragHint}
        className="group flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2 text-left text-foreground transition-colors hover:bg-muted active:cursor-grabbing focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
      >
        {isDir ? (
          <>
            <span className="text-muted-foreground/70">
              {isOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            </span>
            {isOpen ? (
              <FolderOpen className="size-3.5 shrink-0 fill-sun/20 text-sun" />
            ) : (
              <Folder className="size-3.5 shrink-0 fill-sun/20 text-sun" />
            )}
            <span className="min-w-0 truncate font-semibold text-foreground group-hover:text-ember">
              {node.name}
            </span>
          </>
        ) : (
          <>
            <span className="w-3" /> {/* Spacer alignment */}
            {getFileIcon(node.name)}
            <span className="min-w-0 truncate text-muted-foreground group-hover:text-foreground">
              {node.name}
            </span>
          </>
        )}
        <GripVertical
          aria-hidden
          className="ml-auto size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-70 group-focus-visible:opacity-70"
        />
      </button>

      {isDir && isOpen && node.children && node.children.length > 0 && (
        <ul role="group">
          {node.children.map((child) => (
            <TreeNodeItem key={child.path} node={child} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}
