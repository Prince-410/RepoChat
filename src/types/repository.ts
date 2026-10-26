import type { RepositoryStatus } from "@/lib/api/types";

export interface FileTreeNode {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: FileTreeNode[];
}

export interface RepositoryLanguage {
  language: string;
  files: number;
  lines: number;
}

/**
 * A repository as the workspace renders it.
 *
 * Every field is derived from the API: the summary row, the index statistics
 * endpoint and the indexed file tree. There are no defaults standing in for
 * data the server has not returned yet - absent values stay `null` or `0` and
 * the components say so.
 */
export interface Repository {
  id: string;
  owner: string;
  name: string;
  fullName: string;
  description: string | null;
  defaultBranch: string;
  selectedBranch: string | null;
  language: string | null;
  languages: RepositoryLanguage[];
  fileCount: number;
  lineCount: number;
  chunkCount: number;
  updatedAt: string | null;
  status: RepositoryStatus;
  statusMessage: string | null;
  indexedCommitSha: string | null;
  isDemo: boolean;
  fileTree: FileTreeNode[];
}
