export interface FileDetail {
  path: string;
  language: string;
  branch: string;
  commitSha: string;
  lineCount: number;
  content: string;
  truncated: boolean;
  /** Commit-pinned GitHub URL, built only when owner, repo and commit are known. */
  githubUrl: string | null;
  focusStartLine?: number | undefined;
  focusEndLine?: number | undefined;
}
