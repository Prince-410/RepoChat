/**
 * API-to-view-model mapping.
 *
 * The backend speaks snake_case rows and commit-pinned citations; the workspace
 * components speak camelCase view models. Keeping the translation here means a
 * component can never quietly invent a field the server does not send.
 */

import type {
  Answer,
  ChatDetail,
  ChatSummary,
  Citation,
  EvidenceScore,
  FileContent,
  RepositoryStats,
  RepositoryStatus,
  RepositorySummary,
  StoredMessage,
  TreeNode,
} from "@/lib/api/types";
import type { Chat, ChatMessage, FileReference } from "@/types/chat";
import type { FileDetail } from "@/types/file";
import type { FileTreeNode, Repository } from "@/types/repository";

export interface RepositoryHydration {
  stats?: RepositoryStats | null;
  tree?: TreeNode | null;
}

export function toRepository(
  summary: RepositorySummary,
  hydration: RepositoryHydration = {},
): Repository {
  const stats = hydration.stats ?? null;
  const languages = stats?.languages ?? [];
  return {
    id: summary.id,
    owner: summary.owner,
    name: summary.name,
    fullName: summary.full_name,
    description: summary.description,
    defaultBranch: summary.default_branch,
    selectedBranch: summary.selected_branch,
    language: languages[0]?.language ?? null,
    languages,
    fileCount: stats?.files_indexed ?? summary.files_indexed,
    lineCount: stats?.lines_indexed ?? summary.lines_indexed,
    chunkCount: stats?.chunks_indexed ?? summary.chunks_indexed,
    updatedAt: stats?.last_sync_at ?? summary.last_sync_at,
    status: summary.status,
    statusMessage: summary.status_message,
    indexedCommitSha: summary.indexed_commit_sha,
    isDemo: summary.is_demo,
    fileTree: toFileTree(hydration.tree ?? null),
  };
}

function mapTreeNode(node: TreeNode): FileTreeNode {
  const mapped: FileTreeNode = {
    name: node.name,
    path: node.path,
    type: node.kind,
  };
  if (node.kind === "directory" && node.children) {
    mapped.children = [...node.children].sort(compareNodes).map(mapTreeNode);
  }
  return mapped;
}

function compareNodes(a: TreeNode, b: TreeNode): number {
  if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
  return a.name.localeCompare(b.name);
}

export function toFileTree(root: TreeNode | null): FileTreeNode[] {
  if (!root?.children) return [];
  return [...root.children].sort(compareNodes).map(mapTreeNode);
}

export function toChatSummary(summary: ChatSummary): Chat {
  return {
    id: summary.id,
    title: summary.title,
    repositoryId: summary.repository_id,
    branch: summary.branch,
    // The list is already scoped to the active account, so a summary carries
    // no account of its own; a loaded detail supplies it.
    connectionId: null,
    connectionLogin: null,
    createdAt: summary.created_at,
    updatedAt: summary.updated_at,
    messages: [],
    messageCount: summary.message_count,
  };
}

export function toChatDetail(detail: ChatDetail, existing?: Chat): Chat {
  const messages = detail.messages.map(toChatMessage);
  const now = new Date().toISOString();
  return {
    id: detail.id,
    title: detail.title,
    repositoryId: detail.repository_id,
    branch: detail.branch,
    connectionId: detail.connection_id,
    connectionLogin: detail.connection_login,
    createdAt: existing?.createdAt ?? now,
    updatedAt: existing?.updatedAt ?? now,
    messages,
    messageCount: messages.filter((message) => message.role === "user").length,
  };
}

export function citationToFileReference(citation: Citation): FileReference {
  return {
    path: citation.path,
    language: citation.language ?? "text",
    note: citation.description,
    startLine: citation.start_line,
    endLine: citation.end_line,
    commitSha: citation.commit_sha,
    owner: citation.owner,
    repo: citation.repo,
    snippet: citation.snippet,
  };
}

export function answerToChatMessage(
  answer: Answer,
  meta: {
    id: string;
    timestamp: string;
    evidence?: EvidenceScore | null;
  },
): ChatMessage {
  return {
    id: meta.id,
    role: "assistant",
    content: answer.answer,
    timestamp: meta.timestamp,
    fileReferences: answer.citations.map(citationToFileReference),
    suggestedQuestions: answer.follow_up_questions,
    evidence: meta.evidence ?? null,
    insufficientEvidence: answer.insufficient_evidence,
    status: "complete",
  };
}

/**
 * Rebuilds a stored turn.
 *
 * A message that never finished is shown as interrupted or failed, never as a
 * finished answer. The server marks those states separately from the content
 * for exactly this reason.
 */
export function toChatMessage(message: StoredMessage): ChatMessage {
  if (message.role === "user") {
    return {
      id: message.id,
      role: "user",
      content: message.content ?? "",
      timestamp: message.created_at,
      status: "complete",
    };
  }

  if (message.answer) {
    return answerToChatMessage(message.answer, {
      id: message.id,
      timestamp: message.created_at,
      evidence: null,
    });
  }

  const interrupted = message.status === "interrupted" || message.status === "streaming";
  return {
    id: message.id,
    role: "assistant",
    content: message.content ?? "",
    timestamp: message.created_at,
    status: interrupted ? "interrupted" : message.status === "failed" ? "failed" : "complete",
    error: interrupted
      ? "This response was interrupted before it finished."
      : message.status === "failed"
        ? "This response could not be completed."
        : undefined,
  };
}

export function toFileDetail(
  content: FileContent,
  options: {
    owner?: string | undefined;
    repo?: string | undefined;
    startLine?: number | undefined;
    endLine?: number | undefined;
  } = {},
): FileDetail {
  const { owner, repo, startLine, endLine } = options;
  const hasFocus = startLine !== undefined && endLine !== undefined;
  return {
    path: content.path,
    language: content.language ?? "text",
    branch: content.branch,
    commitSha: content.commit_sha,
    lineCount: content.line_count,
    content: content.content,
    truncated: content.truncated,
    githubUrl: fileGithubUrl(
      owner,
      repo,
      content.commit_sha,
      content.path,
      hasFocus ? { startLine, endLine } : undefined,
    ),
    focusStartLine: hasFocus ? startLine : undefined,
    focusEndLine: hasFocus ? endLine : undefined,
  };
}

export function fileGithubUrl(
  owner: string | undefined,
  repo: string | undefined,
  commitSha: string,
  path: string,
  focus?: { startLine: number; endLine: number },
): string | null {
  if (!owner || !repo || !commitSha) return null;
  const encodedPath = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const base = `https://github.com/${owner}/${repo}/blob/${commitSha}/${encodedPath}`;
  return focus ? `${base}#L${focus.startLine}-L${focus.endLine}` : base;
}

const STATUS_LABELS: Record<RepositoryStatus, string> = {
  not_indexed: "Not indexed",
  queued: "Queued",
  indexing: "Indexing",
  ready: "Indexed",
  stale: "Out of date",
  failed: "Indexing failed",
};

export function repositoryStatusLabel(status: RepositoryStatus): string {
  return STATUS_LABELS[status];
}

const STEP_PHRASES: Record<string, string> = {
  queued: "Queued",
  fetching_tree: "Reading the repository tree",
  downloading: "Downloading files",
  filtering: "Deciding what to index",
  chunking: "Splitting files into chunks",
  embedding_chunks: "Embedding chunks",
  writing_vectors: "Writing vectors",
  done: "Finishing up",
};

export function humanizeIndexStep(step: string | null): string {
  if (!step) return "Preparing indexing";
  const phrase = STEP_PHRASES[step];
  if (phrase) return phrase;
  return step.replace(/_/g, " ").replace(/^./, (character) => character.toUpperCase());
}

export function shortCommit(sha: string | null): string {
  if (!sha) return "";
  return sha.slice(0, 7);
}

/**
 * Retrieval relevance is not answer confidence, so it is described as a match
 * label and never as a percentage.
 */
export function evidenceSummary(evidence: EvidenceScore | null | undefined): string | null {
  if (!evidence) return null;
  switch (evidence.label) {
    case "strong":
      return "Strong retrieval match";
    case "moderate":
      return "Moderate retrieval match";
    case "weak":
      return "Weak retrieval match";
  }
}

export function titleFromQuestion(question: string): string {
  const singleLine = question.replace(/\s+/g, " ").trim();
  return singleLine.length > 80 ? `${singleLine.slice(0, 77)}…` : singleLine;
}
