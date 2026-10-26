export interface FileTreeNode {
  name: string;
  path: string;
  type: "file" | "directory";
  language?: string;
  children?: FileTreeNode[];
}

export interface Repository {
  id: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  branches: string[];
  language: string;
  fileCount: number;
  lineCount: number;
  updatedAt: string;
  fileTree: FileTreeNode[];
}
