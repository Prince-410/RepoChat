/**
 * Chat and message persistence.
 *
 * Conversations are owned by a session *and* by the GitHub account they were
 * created under. The sidebar shows only the active account's chats; a chat from
 * another account is hidden until that account is switched to. Removing an
 * account removes its chats.
 *
 * Every message records the repository, branch and **commit SHA** it was
 * answered from. That is what makes a historical answer auditable - if the
 * branch moves on, last month's answer still names the exact source it was
 * derived from.
 */

import { AppError } from "../../core/errors";
import { getDb, requireOk } from "../../db/supabase";
import { getActiveConnectionId } from "../github/connection-service";

export interface ChatRow {
  id: string;
  session_id: string;
  connection_id: string | null;
  repository_id: string | null;
  branch: string | null;
  indexed_commit_sha: string | null;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  id: string;
  chat_id: string;
  session_id: string;
  role: "user" | "assistant";
  status: "pending" | "streaming" | "complete" | "interrupted" | "failed";
  content: string | null;
  citations: unknown;
  related_files: unknown;
  follow_ups: unknown;
  insufficient_evidence: boolean;
  retrieval_meta: unknown;
  repository_id: string | null;
  branch: string | null;
  commit_sha: string | null;
  provider: string | null;
  model: string | null;
  latency_ms: number | null;
  token_usage: unknown;
  error_code: string | null;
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

export interface StoredMessage {
  id: string;
  role: "user" | "assistant";
  status: MessageRow["status"];
  created_at: string;
  content: string | null;
  answer: {
    answer: string;
    citations: Array<{
      path: string;
      start_line: number;
      end_line: number;
      commit_sha: string;
      language: string | null;
      description: string;
      snippet: string;
    }>;
    related_files: string[];
    follow_up_questions: string[];
    insufficient_evidence: boolean;
  } | null;
  error_code: string | null;
}

const DEFAULT_TITLE = "New chat";
const MAX_TITLE = 200;

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export async function createChat(
  sessionId: string,
  input: {
    connectionId?: string | null;
    repositoryId: string | null;
    branch: string | null;
    indexedCommitSha: string | null;
  },
): Promise<ChatRow> {
  const row = requireOk(
    await getDb()
      .from("chats")
      .insert({
        session_id: sessionId,
        connection_id:
          input.connectionId === undefined
            ? await getActiveConnectionId(sessionId)
            : input.connectionId,
        repository_id: input.repositoryId,
        branch: input.branch,
        indexed_commit_sha: input.indexedCommitSha,
        title: DEFAULT_TITLE,
      })
      .select("*")
      .single(),
    "create chat",
  );
  return row as unknown as ChatRow;
}

/**
 * Chats visible under the active account.
 *
 * A null `connection_id` is a conversation from before chats were scoped to an
 * account; it stays visible rather than disappearing from history, and is not
 * deleted when any one account is removed.
 */
export async function listChats(
  sessionId: string,
  options: { limit: number; offset: number },
): Promise<{ items: ChatSummary[]; limit: number; offset: number; total: number }> {
  const activeId = await getActiveConnectionId(sessionId);
  if (!activeId) {
    return { items: [], limit: options.limit, offset: options.offset, total: 0 };
  }

  const db = getDb();
  const visible = `connection_id.eq.${activeId},connection_id.is.null`;
  const [{ data, error }, { count }] = await Promise.all([
    db
      .from("chats")
      .select("*, repositories(full_name)")
      .eq("session_id", sessionId)
      .or(visible)
      .order("updated_at", { ascending: false })
      .range(options.offset, options.offset + options.limit - 1),
    db
      .from("chats")
      .select("id", { count: "exact", head: true })
      .eq("session_id", sessionId)
      .or(visible),
  ]);

  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `list chats failed: ${error.message}` });
  }

  const rows = (data ?? []) as (ChatRow & { repositories?: { full_name: string } | null })[];

  // Message counts in one grouped query rather than N per chat.
  const ids = rows.map((row) => row.id);
  const counts = new Map<string, number>();
  if (ids.length > 0) {
    const { data: messageRows } = await db
      .from("messages")
      .select("chat_id")
      .in("chat_id", ids)
      .eq("role", "user");
    for (const row of (messageRows ?? []) as { chat_id: string }[]) {
      counts.set(row.chat_id, (counts.get(row.chat_id) ?? 0) + 1);
    }
  }

  return {
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      repository_id: row.repository_id,
      repository_full_name: row.repositories?.full_name ?? null,
      branch: row.branch,
      indexed_commit_sha: row.indexed_commit_sha,
      created_at: row.created_at,
      updated_at: row.updated_at,
      message_count: counts.get(row.id) ?? 0,
    })),
    limit: options.limit,
    offset: options.offset,
    total: count ?? 0,
  };
}

/** Loads a chat and re-checks ownership in one step. */
export async function loadChat(sessionId: string, chatId: string): Promise<ChatRow> {
  const { data, error } = await getDb()
    .from("chats")
    .select("*")
    .eq("id", chatId)
    .eq("session_id", sessionId)
    .maybeSingle();

  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `load chat failed: ${error.message}` });
  }
  if (!data) throw new AppError("CHAT_NOT_FOUND");
  return data as unknown as ChatRow;
}

export interface ChatAccount {
  connectionId: string | null;
  login: string | null;
  /** Null-account chats predate account scoping and stay visible. */
  isActive: boolean;
}

/** Which account a chat belongs to, and whether it is the active one. */
export async function getChatAccount(sessionId: string, chat: ChatRow): Promise<ChatAccount> {
  const activeId = await getActiveConnectionId(sessionId);
  if (!chat.connection_id) {
    return { connectionId: null, login: null, isActive: true };
  }

  const { data } = await getDb()
    .from("github_connections")
    .select("github_login")
    .eq("id", chat.connection_id)
    .eq("session_id", sessionId)
    .maybeSingle();

  return {
    connectionId: chat.connection_id,
    login: (data as { github_login: string } | null)?.github_login ?? null,
    isActive: chat.connection_id === activeId,
  };
}

/**
 * Refuses to continue a chat that belongs to an account which is not active.
 *
 * The caller can switch accounts and retry; answering here would mix one
 * identity's repository access into another identity's conversation.
 */
export async function assertChatActive(sessionId: string, chat: ChatRow): Promise<void> {
  const account = await getChatAccount(sessionId, chat);
  if (account.isActive) return;
  throw new AppError("ACCOUNT_SWITCH_REQUIRED", {
    message: account.login
      ? `Switch to @${account.login} to continue this conversation.`
      : "Switch to the account that owns this conversation to continue.",
    logReason: "chat belongs to an inactive github account",
  });
}

export async function listMessages(sessionId: string, chatId: string): Promise<StoredMessage[]> {
  await loadChat(sessionId, chatId);

  const { data, error } = await getDb()
    .from("messages")
    .select("*")
    .eq("chat_id", chatId)
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true });

  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `load messages failed: ${error.message}` });
  }

  return ((data ?? []) as MessageRow[]).map(toStoredMessage);
}

export function toStoredMessage(row: MessageRow): StoredMessage {
  if (row.role === "user") {
    return {
      id: row.id,
      role: "user",
      status: row.status,
      created_at: row.created_at,
      content: row.content,
      answer: null,
      error_code: null,
    };
  }

  const citations = asArray(row.citations) as StoredMessage["answer"] extends null
    ? never
    : NonNullable<StoredMessage["answer"]>["citations"];
  const related = asArray(row.related_files) as string[];
  const followUps = asArray(row.follow_ups) as string[];

  // An interrupted or failed message must not be rendered as a finished
  // answer; the UI needs to see the status to say so.
  const usable =
    row.status === "complete" && typeof row.content === "string" && row.content.length > 0;

  return {
    id: row.id,
    role: "assistant",
    status: row.status,
    created_at: row.created_at,
    content: row.content,
    answer: usable
      ? {
          answer: row.content as string,
          citations,
          related_files: related,
          follow_up_questions: followUps,
          insufficient_evidence: row.insufficient_evidence,
        }
      : null,
    error_code: row.error_code,
  };
}

export async function renameChat(
  sessionId: string,
  chatId: string,
  title: string,
): Promise<ChatRow> {
  await loadChat(sessionId, chatId);
  const trimmed = title.trim().slice(0, MAX_TITLE);
  if (trimmed.length === 0) {
    throw new AppError("VALIDATION_FAILED", { message: "A chat title cannot be empty." });
  }
  const row = requireOk(
    await getDb()
      .from("chats")
      .update({ title: trimmed, updated_at: new Date().toISOString() })
      .eq("id", chatId)
      .eq("session_id", sessionId)
      .select("*")
      .single(),
    "rename chat",
  );
  return row as unknown as ChatRow;
}

export async function deleteChat(sessionId: string, chatId: string): Promise<boolean> {
  await loadChat(sessionId, chatId);
  // Messages cascade from the chat.
  const { data, error } = await getDb()
    .from("chats")
    .delete()
    .eq("id", chatId)
    .eq("session_id", sessionId)
    .select("id");
  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `delete chat failed: ${error.message}` });
  }
  return (data ?? []).length > 0;
}

export interface UserMessageInput {
  sessionId: string;
  chatId: string;
  content: string;
  repositoryId: string | null;
  branch: string | null;
  commitSha: string | null;
}

export async function appendUserMessage(input: UserMessageInput): Promise<string> {
  const row = requireOk(
    await getDb()
      .from("messages")
      .insert({
        chat_id: input.chatId,
        session_id: input.sessionId,
        role: "user",
        status: "complete",
        content: input.content,
        repository_id: input.repositoryId,
        branch: input.branch,
        commit_sha: input.commitSha,
      })
      .select("id")
      .single(),
    "append user message",
  );

  // First question names the chat, so the history list is meaningful without
  // the user having to rename anything.
  const chat = await loadChat(input.sessionId, input.chatId);
  if (chat.title === DEFAULT_TITLE) {
    await getDb()
      .from("chats")
      .update({ title: deriveTitle(input.content), updated_at: new Date().toISOString() })
      .eq("id", input.chatId)
      .eq("session_id", input.sessionId);
  } else {
    await getDb()
      .from("chats")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", input.chatId)
      .eq("session_id", input.sessionId);
  }

  return insertedId(row);
}

/** A short, readable chat title derived from the first question. */
export function deriveTitle(question: string): string {
  const trimmed = question.replace(/\s+/g, " ").trim();
  if (trimmed.length <= 60) return trimmed;
  const cut = trimmed.slice(0, 60);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 30 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export async function createAssistantMessage(input: {
  sessionId: string;
  chatId: string;
  repositoryId: string | null;
  branch: string | null;
  commitSha: string | null;
}): Promise<string> {
  const row = requireOk(
    await getDb()
      .from("messages")
      .insert({
        chat_id: input.chatId,
        session_id: input.sessionId,
        role: "assistant",
        status: "pending",
        repository_id: input.repositoryId,
        branch: input.branch,
        commit_sha: input.commitSha,
      })
      .select("id")
      .single(),
    "create assistant message",
  );
  return insertedId(row);
}

/**
 * Streams progress into a message row.
 *
 * Called with the partial text while tokens arrive so a client that reconnects
 * mid-stream sees whatever arrived, then once at the end with the verified
 * answer.
 */
export async function updateAssistantMessage(
  sessionId: string,
  messageId: string,
  update: {
    status?: MessageRow["status"];
    content?: string | null;
    citations?: unknown;
    relatedFiles?: unknown;
    followUps?: unknown;
    insufficientEvidence?: boolean;
    retrievalMeta?: unknown;
    provider?: string;
    model?: string;
    latencyMs?: number;
    tokenUsage?: unknown;
    errorCode?: string;
  },
): Promise<void> {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (update.status !== undefined) patch["status"] = update.status;
  if (update.content !== undefined) patch["content"] = update.content;
  if (update.citations !== undefined) patch["citations"] = update.citations;
  if (update.relatedFiles !== undefined) patch["related_files"] = update.relatedFiles;
  if (update.followUps !== undefined) patch["follow_ups"] = update.followUps;
  if (update.insufficientEvidence !== undefined) {
    patch["insufficient_evidence"] = update.insufficientEvidence;
  }
  if (update.retrievalMeta !== undefined) patch["retrieval_meta"] = update.retrievalMeta;
  if (update.provider !== undefined) patch["provider"] = update.provider;
  if (update.model !== undefined) patch["model"] = update.model;
  if (update.latencyMs !== undefined) patch["latency_ms"] = update.latencyMs;
  if (update.tokenUsage !== undefined) patch["token_usage"] = update.tokenUsage;
  if (update.errorCode !== undefined) patch["error_code"] = update.errorCode;

  await getDb().from("messages").update(patch).eq("id", messageId).eq("session_id", sessionId);
}

/**
 * Prior turns, for conversational follow-ups.
 *
 * `excludeMessageId` is the question just persisted for the current request. It
 * is already represented by the full prompt below, so including it here would
 * send the same question to the model twice - once as quoted history and once
 * as the question to answer.
 */
export async function recentTurns(
  sessionId: string,
  chatId: string,
  limit: number,
  excludeMessageId?: string,
): Promise<{ role: "user" | "assistant"; content: string }[]> {
  let query = getDb()
    .from("messages")
    .select("role, content, status")
    .eq("chat_id", chatId)
    .eq("session_id", sessionId)
    .eq("status", "complete");
  if (excludeMessageId) query = query.neq("id", excludeMessageId);

  const { data } = await query.order("created_at", { ascending: false }).limit(limit);

  return ((data ?? []) as { role: "user" | "assistant"; content: string | null }[])
    .filter((row) => typeof row.content === "string" && row.content.length > 0)
    .reverse()
    .map((row) => ({ role: row.role, content: row.content as string }));
}
/** PostgREST `.single()` is typed nullable; an inserted row never is. */
function insertedId(row: { id: string } | null): string {
  if (!row) {
    throw new AppError("INTERNAL_ERROR", { logReason: "insert returned no row" });
  }
  return row.id;
}
