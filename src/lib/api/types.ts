/**
 * Shared API contract types.
 *
 * Type-only module: importing it from the browser costs nothing at runtime.
 * The server validates incoming payloads and outgoing shapes with zod; these
 * declarations describe the same contract for the client and for editors.
 */

export type RepositoryStatus = "not_indexed" | "queued" | "indexing" | "ready" | "stale" | "failed";
export type IndexJobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type MessageRole = "user" | "assistant";
export type MessageStatus = "pending" | "streaming" | "complete" | "interrupted" | "failed";

export interface RepositorySummary {
  id: string;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  visibility: "public" | "private" | "internal";
  default_branch: string;
  selected_branch: string | null;
  indexed_commit_sha: string | null;
  status: RepositoryStatus;
  status_message: string | null;
  last_sync_at: string | null;
  last_error_code: string | null;
  files_indexed: number;
  chunks_indexed: number;
  lines_indexed: number;
  is_demo: boolean;
}

export interface RepositoryStats {
  files_indexed: number;
  chunks_indexed: number;
  lines_indexed: number;
  bytes_indexed: number;
  languages: { language: string; files: number; lines: number }[];
  last_sync_at: string | null;
  indexed_commit_sha: string | null;
}

export interface IndexJob {
  id: string;
  repository_id: string;
  branch: string;
  target_commit_sha: string | null;
  status: IndexJobStatus;
  step: string | null;
  progress_percent: number;
  files_discovered: number;
  files_processed: number;
  files_skipped: number;
  files_failed: number;
  chunks_created: number;
  attempt: number;
  error_code: string | null;
  error_summary: string | null;
  queued_at: string;
  finished_at: string | null;
}

export interface GitHubRepositoryOption {
  id: number;
  full_name: string;
  description: string | null;
  private: boolean;
  default_branch: string;
  pushed_at: string | null;
}

/**
 * GitHub connection state.
 *
 * `oauth_configured` and `connect_url` are null when the OAuth app is not set
 * up, which is how the UI knows to hide the "Connect GitHub" button rather than
 * offering a link that would fail.
 *
 * A session can hold several accounts; `login` is the active one and `accounts`
 * powers the switcher.
 */
export interface GitHubAccountSummary {
  id: string;
  login: string;
  active: boolean;
}

export interface GitHubStatus {
  connected: boolean;
  login: string | null;
  oauth_configured: boolean;
  connect_url: string | null;
  accounts: GitHubAccountSummary[];
}

export interface TreeNode {
  name: string;
  path: string;
  kind: "file" | "directory";
  children?: TreeNode[];
}

export interface FileContent {
  path: string;
  branch: string;
  commit_sha: string;
  language: string | null;
  line_count: number;
  content: string;
  truncated: boolean;
}

/**
 * A verified citation. Every field is checked against the indexed snapshot
 * before the response is sent, so a path or line range that appears here is
 * guaranteed to exist at `commit_sha`.
 */
export interface Citation {
  path: string;
  start_line: number;
  end_line: number;
  commit_sha: string;
  language: string | null;
  description: string;
  snippet: string;
  /** Repository coordinates, for a commit-pinned GitHub link. */
  owner?: string;
  repo?: string;
}

/**
 * A verified answer.
 *
 * This is the *server's* view after verification, not the model's: citations
 * name retrieved blocks that exist at `commit_sha`, and the snippet is the
 * retrieved text rather than anything the model wrote.
 *
 * `rejected_citations` counts references the model invented. It is present
 * when the answer came straight from the engine and absent when it was
 * replayed from storage, so consumers must not depend on it.
 */
export interface Answer {
  answer: string;
  citations: Citation[];
  related_files: string[];
  follow_up_questions: string[];
  insufficient_evidence: boolean;
  rejected_citations?: number;
}

export interface StoredMessage {
  id: string;
  role: MessageRole;
  status: MessageStatus;
  content: string | null;
  answer: Answer | null;
  created_at: string;
}

export interface ChatSummary {
  id: string;
  title: string;
  repository_id: string | null;
  repository_full_name: string | null;
  branch: string | null;
  indexed_commit_sha: string | null;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface ChatDetail {
  id: string;
  title: string;
  connection_id: string | null;
  connection_login: string | null;
  /** False when the chat belongs to an account that is not currently active. */
  account_active: boolean;
  repository_id: string | null;
  branch: string | null;
  indexed_commit_sha: string | null;
  messages: StoredMessage[];
}

export interface Paginated<T> {
  items: T[];
  limit: number;
  offset: number;
  total?: number | undefined;
}

/**
 * Approximate retrieval relevance, NOT a probability that the answer is
 * correct. Normalized from hybrid vector + lexical scores. `null` when the
 * question could not be answered from the index at all.
 */
export interface EvidenceScore {
  label: "strong" | "moderate" | "weak";
  value: number;
  basis: "hybrid_retrieval";
}

/**
 * A predefined codebase action.
 *
 * These are real operations run against the index, not canned prompts: each one
 * goes through the same retrieval, generation and citation verification as a
 * normal question.
 */
export type AskAction =
  | "explain_file"
  | "summarize_repository"
  | "find_similar_code"
  | "show_dependencies"
  | "explain_symbol"
  | "find_api_endpoints"
  | "explain_data_flow"
  | "onboarding_guide";

/** Metadata the engine reports alongside an answer, outside the answer itself. */
export interface AnswerProvenance {
  commit_sha: string | null;
  model: string;
  provider: string;
  latency_ms: number;
}

// ---------------------------------------------------------------------------
// Streaming
// ---------------------------------------------------------------------------

export type AskStreamEvent =
  | { type: "start"; request_id: string; user_message_id: string; assistant_message_id: string }
  | { type: "status"; stage: string; detail: string }
  | { type: "delta"; text: string }
  | { type: "final"; message_id: string; answer: Answer; evidence: EvidenceScore | null }
  | { type: "error"; code: string; message: string }
  | { type: "done" };

export type IndexStreamEvent =
  | { type: "start"; job: IndexJob }
  | { type: "progress"; job: IndexJob }
  | { type: "done"; job: IndexJob }
  | { type: "error"; code: string; message: string };
