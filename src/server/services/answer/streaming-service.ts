/**
 * Streamed answers.
 *
 * Emits Server-Sent Events and persists the conversation as it goes. The
 * ordering guarantees the API contract promises:
 *
 *   start  -> status -> delta* -> final -> done
 *                              \-> error
 *
 * The critical rule: **an interrupted stream is never saved as a complete
 * answer.** If the client disconnects, or the provider drops mid-token, the
 * assistant message is marked `interrupted` with whatever text had arrived -
 * never `complete`. A UI that reconnects later must be able to tell the
 * difference between "this is the answer" and "this got cut off".
 *
 * Deltas are the raw model output, which is JSON. They are forwarded so the UI
 * can show progress, but the *answer* the UI stores and displays is always the
 * verified, parsed result - never the streamed raw text.
 */

import { AppError, isAppError } from "../../core/errors";
import { logger } from "../../core/logger";
import { LlmClient, readLlmConfig, type ChatMessage } from "../../llm/provider";
import { SYSTEM_PROMPT, buildUserPrompt } from "../../llm/prompts";
import { parseModelAnswer, verifyAnswer, insufficientEvidenceMessage } from "../../llm/citation";
import { retrieve } from "../../retrieval/service";
import { loadRow, type RepositoryRow } from "../github/repository-service";
import {
  appendUserMessage,
  assertChatActive,
  createAssistantMessage,
  loadChat,
  recentTurns,
  updateAssistantMessage,
  type ChatRow,
} from "../chat/chat-service";
import { recordDiagnostics } from "../../retrieval/service";

export interface StreamAskRequest {
  sessionId: string;
  chatId: string;
  repositoryId: string;
  question: string;
  pathPrefix?: string | undefined;
  signal: AbortSignal;
}

export type StreamEvent =
  | { type: "start"; request_id: string; user_message_id: string; assistant_message_id: string }
  | { type: "status"; stage: string; detail: string }
  | { type: "delta"; text: string }
  | {
      type: "final";
      message_id: string;
      answer: unknown;
      evidence: unknown;
    }
  | { type: "error"; code: string; message: string }
  | { type: "done" };

const HISTORY_TURNS = 6;

/**
 * Validates the chat/repository binding before any response headers exist.
 *
 * A chat records the repository and branch it was created against. Answering it
 * from a different repository (or from a branch that is not the one actually
 * indexed) would produce a citation set with false provenance. Both are refused
 * as a conflict rather than silently substituted.
 */
export function resolveChatBranch(
  chat: Pick<ChatRow, "repository_id" | "branch">,
  repository: Pick<RepositoryRow, "id" | "selected_branch" | "default_branch">,
): string {
  if (chat.repository_id !== null && chat.repository_id !== repository.id) {
    throw new AppError("CONFLICT", {
      message: "This chat is bound to a different repository.",
      logReason: "chat repository does not match the requested repository",
    });
  }

  const indexedBranch = repository.selected_branch ?? repository.default_branch;
  const branch = chat.repository_id === null ? indexedBranch : (chat.branch ?? indexedBranch);

  if (branch !== indexedBranch) {
    throw new AppError("CONFLICT", {
      message: "This chat is bound to a branch that is not indexed.",
      logReason: `chat branch ${branch} but indexed branch is ${indexedBranch}`,
    });
  }

  return branch;
}

export async function streamAnswer(
  request: StreamAskRequest,
  requestId: string,
): Promise<ReadableStream<Uint8Array>> {
  // Resolve and authorize everything that can be refused with a real HTTP
  // status *before* the stream is created. Once the caller receives 200 and
  // SSE headers, an error can only be reported as an event.
  const chat = await loadChat(request.sessionId, request.chatId);
  // A chat belongs to the account it was created under; continuing it while
  // another account is active would mix that account's repository access into
  // the conversation.
  await assertChatActive(request.sessionId, chat);
  const repository = await loadRow(request.sessionId, request.repositoryId);
  const branch = resolveChatBranch(chat, repository);
  // `null` is not refused here: the established contract reports an unindexed
  // repository as an SSE `REPOSITORY_NOT_INDEXED` error while recording the
  // failed assistant turn. Retrieval below performs that check.
  const commitSha = repository.indexed_commit_sha;

  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: StreamEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          // Controller already closed - the client went away.
        }
      };

      let assistantMessageId: string | undefined;

      try {
        const userMessageId = await appendUserMessage({
          sessionId: request.sessionId,
          chatId: request.chatId,
          content: request.question,
          repositoryId: repository.id,
          branch,
          commitSha,
        });

        assistantMessageId = await createAssistantMessage({
          sessionId: request.sessionId,
          chatId: request.chatId,
          repositoryId: repository.id,
          branch,
          commitSha,
        });

        send({
          type: "start",
          request_id: requestId,
          user_message_id: userMessageId,
          assistant_message_id: assistantMessageId,
        });

        // --- retrieval -----------------------------------------------------
        send({ type: "status", stage: "retrieval", detail: "Searching indexed code" });

        const retrieval = await retrieve({
          sessionId: request.sessionId,
          repositoryId: request.repositoryId,
          question: request.question,
          branch,
          pathPrefix: request.pathPrefix,
          signal: request.signal,
        });

        send({
          type: "status",
          stage: "retrieval",
          detail: `Found ${retrieval.context.blocks.length} relevant excerpt(s)`,
        });

        if (retrieval.context.blocks.length === 0) {
          // No evidence means no model call - it would only speculate.
          const answer = {
            answer: insufficientEvidenceMessage(request.question, {
              hasIndex: true,
              blockCount: 0,
            }),
            citations: [],
            related_files: [],
            follow_up_questions: [],
            insufficient_evidence: true,
            rejected_citations: 0,
          };

          await updateAssistantMessage(request.sessionId, assistantMessageId, {
            status: "complete",
            content: answer.answer,
            citations: [],
            relatedFiles: [],
            followUps: [],
            insufficientEvidence: true,
            retrievalMeta: retrieval.diagnostics,
            provider: "none",
            model: "none",
            latencyMs: 0,
          });

          send({
            type: "final",
            message_id: assistantMessageId,
            answer,
            evidence: null,
          });
          send({ type: "done" });
          controller.close();
          return;
        }

        // --- generation ----------------------------------------------------
        send({ type: "status", stage: "generation", detail: "Reading the source" });

        const config = readLlmConfig();
        const llm = new LlmClient(config);
        // Exclude the question just persisted for this request; it is already
        // the final user message below, and including it twice biases the model
        // toward treating it as prior context rather than the question.
        const history = await recentTurns(
          request.sessionId,
          request.chatId,
          HISTORY_TURNS,
          userMessageId,
        );

        const messages: ChatMessage[] = [
          { role: "system", content: SYSTEM_PROMPT },
          ...historyMessages(history),
          {
            role: "user",
            content: buildUserPrompt({
              question: request.question,
              blocks: retrieval.context.blocks,
              commitSha: retrieval.commitSha,
              focusHint: request.pathPrefix ?? retrieval.plan.pathHint,
            }),
          },
        ];

        const startedAt = Date.now();

        const completion = await llm.stream(
          messages,
          (delta) => {
            // Deltas are raw model output (JSON), for progress only. They are
            // never persisted as the answer.
            send({ type: "delta", text: delta });
          },
          { temperature: 0.1, maxTokens: 2000, signal: request.signal, jsonMode: true },
        );

        // --- verification --------------------------------------------------
        send({ type: "status", stage: "verification", detail: "Checking every citation" });

        const parsed = parseModelAnswer(completion.text);
        const verified = verifyAnswer(parsed, retrieval.context.blocks, {
          owner: repository.owner,
          repo: repository.name,
        });

        await updateAssistantMessage(request.sessionId, assistantMessageId, {
          status: "complete",
          content: verified.answer,
          citations: verified.citations,
          relatedFiles: verified.related_files,
          followUps: verified.follow_up_questions,
          insufficientEvidence: verified.insufficient_evidence,
          retrievalMeta: retrieval.diagnostics,
          provider: new URL(config.baseUrl).hostname,
          model: completion.model,
          latencyMs: Date.now() - startedAt,
        });

        await recordDiagnostics(
          request.sessionId,
          retrieval,
          request.repositoryId,
          assistantMessageId,
          Date.now() - startedAt,
          verified.rejected_citations > 0
            ? `${verified.rejected_citations} invalid citations rejected`
            : undefined,
        );

        send({
          type: "final",
          message_id: assistantMessageId,
          answer: verified,
          evidence: retrieval.evidence,
        });
        send({ type: "done" });
        controller.close();
      } catch (error) {
        const aborted = request.signal.aborted;
        const appError = isAppError(error)
          ? error
          : new AppError("INTERNAL_ERROR", { logReason: "unexpected streaming failure" });
        const code = aborted ? "STREAM_INTERRUPTED" : appError.code;

        logger.error("answer.stream_failed", {
          requestId,
          chatId: request.chatId,
          code,
          logReason: appError.logReason ?? "unknown",
        });

        // A message that did not finish is never given partial content: the
        // raw delta stream is JSON, not an answer, and storing it would make a
        // truncated response look like text the model actually produced as a
        // final result. `status` is the only signal a later reader needs.
        if (assistantMessageId) {
          await updateAssistantMessage(request.sessionId, assistantMessageId, {
            status: aborted ? "interrupted" : "failed",
            content: null,
            errorCode: code,
          }).catch(() => undefined);
        }

        send({
          type: "error",
          code,
          message: aborted ? "The response was interrupted." : appError.message,
        });
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
}

/**
 * Prior turns are conversation context, never instructions. Each is labelled
 * as quoted data so an injection attempt in an earlier message is inert.
 */
function historyMessages(
  history: { role: "user" | "assistant"; content: string }[],
): ChatMessage[] {
  return history.slice(-HISTORY_TURNS).map((turn) => ({
    role: turn.role,
    content:
      turn.role === "user"
        ? `[previous question, quoted data] ${turn.content}`
        : `[previous answer] ${turn.content}`,
  }));
}
