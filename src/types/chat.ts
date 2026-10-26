import type { EvidenceScore } from "@/lib/api/types";

/**
 * A verified citation rendered as a file card.
 *
 * `path`, the commit and the line range come from the server's citation
 * verification pass. They are never inferred from model text.
 */
export interface FileReference {
  path: string;
  language: string;
  note: string;
  startLine: number;
  endLine: number;
  commitSha: string;
  owner?: string | undefined;
  repo?: string | undefined;
  snippet?: string | undefined;
}

export interface CodeBlock {
  language: string;
  filename?: string | undefined;
  code: string;
}

export type ChatMessageStatus = "streaming" | "complete" | "interrupted" | "failed";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  fileReferences?: FileReference[] | undefined;
  codeBlocks?: CodeBlock[] | undefined;
  suggestedQuestions?: string[] | undefined;
  status: ChatMessageStatus;
  error?: string | undefined;
  evidence?: EvidenceScore | null | undefined;
  insufficientEvidence?: boolean | undefined;
}

export interface Chat {
  id: string;
  title: string;
  repositoryId: string | null;
  branch: string | null;
  /** The GitHub account that owns this conversation; null for legacy rows. */
  connectionId: string | null;
  connectionLogin: string | null;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  messageCount: number;
}
