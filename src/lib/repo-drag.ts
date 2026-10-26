import type { FileTreeNode } from "@/types/repository";

/**
 * Custom MIME type carried by repository tree drags. MIME types are
 * case-insensitive and browsers normalise them to lowercase, so keep it
 * lowercase here as well.
 */
export const REPO_PATH_MIME = "application/x-repochat-path";

export interface RepoPathDrag {
  path: string;
  kind: FileTreeNode["type"];
}

const MAX_PATH_LENGTH = 512;

export function setRepoPathDrag(
  dataTransfer: DataTransfer,
  node: Pick<FileTreeNode, "path" | "type">,
): void {
  const payload: RepoPathDrag = { path: node.path, kind: node.type };
  dataTransfer.effectAllowed = "copy";
  dataTransfer.setData(REPO_PATH_MIME, JSON.stringify(payload));
  // Plain text keeps the drag meaningful in editors and other drop targets.
  dataTransfer.setData("text/plain", node.path);
}

export function hasRepoPathDrag(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types).includes(REPO_PATH_MIME);
}

export function readRepoPathDrag(dataTransfer: DataTransfer | null): RepoPathDrag | null {
  if (!dataTransfer) return null;
  const raw = dataTransfer.getData(REPO_PATH_MIME);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { path, kind } = parsed as { path?: unknown; kind?: unknown };
    if (typeof path !== "string") return null;
    const trimmed = path.trim();
    if (!trimmed || trimmed.length > MAX_PATH_LENGTH) return null;
    if (kind !== "file" && kind !== "directory") return null;
    return { path: trimmed, kind };
  } catch {
    return null;
  }
}

export function composeQuestion(target: RepoPathDrag, text: string): string {
  const noun = target.kind === "directory" ? "folder" : "file";
  const question = text.trim();
  if (question) return `About the ${noun} \`${target.path}\`: ${question}`;
  return target.kind === "directory"
    ? `Explain the folder \`${target.path}\` and what it contains.`
    : `Explain the file \`${target.path}\` and what it does.`;
}

/**
 * Retrieval matches paths with `LIKE prefix || '%'`, so a folder needs its
 * trailing slash to avoid scoping to sibling folders with the same prefix.
 */
export function pathScopeFor(target: RepoPathDrag): string {
  if (target.kind === "file") return target.path;
  return `${target.path.replace(/\/+$/, "")}/`;
}
