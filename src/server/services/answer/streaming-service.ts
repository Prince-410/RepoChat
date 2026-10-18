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
import { loadRow } from "../github/repository-service";
import {
  appendUserMessage,
  createAssistantMessage,
  loadChat,
  recentTurns,
  updateAssistantMessage,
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

export async function streamAnswer(
  request: StreamAskRequest,
  requestId: string,
): Promise<ReadableStream<Uint8Array>> {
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
      let rawText = "";
      let interrupted = false;

      try {
        // The chat must exist and belong to this session before anything is
        // written to it.
        const chat = await loadChat(request.sessionId, request.chatId);
        const repository = await loadRow(request.sessionId, request.repositoryId);
        const branch = repository.selected_branch ?? repository.default_branch;

        const userMessageId = await appendUserMessage({
          sessionId: request.sessionId,
          chatId: request.chatId,
          content: request.question,
          repositoryId: repository.id,
          branch,
          commitSha: repository.indexed_commit_sha,
        });

        assistantMessageId = await createAssistantMessage({
          sessionId: request.sessionId,
          chatId: request.chatId,
          repositoryId: repository.id,
          branch,
          commitSha: repository.indexed_commit_sha,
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
              hasIndex: Boolean(repository.indexed_commit_sha),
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
        const history = await recentTurns(request.sessionId, request.chatId, HISTORY_TURNS);

        const messages: ChatMessage[] = [
          { role: "system", content: SYSTEM_PROMPT },
          ...historyMessages(history, assistantMessageId),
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
            rawText += delta;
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
        interrupted = !request.signal.aborted;
        const appError = isAppError(error)
          ? error
          : new AppError("INTERNAL_ERROR", { logReason: "unexpected streaming failure" });

        logger.error("answer.stream_failed", {
          requestId,
          chatId: request.chatId,
          code: appError.code,
          logReason: appError.logReason ?? "unknown",
        });

        // Persist whatever arrived, but never as a finished answer.
        if (assistantMessageId) {
          await updateAssistantMessage(request.sessionId, assistantMessageId, {
            status: request.signal.aborted ? "interrupted" : "failed",
            content: rawText.length > 0 ? rawText : null,
            errorCode: appError.code,
          }).catch(() => undefined);
        }

        send({
          type: "error",
          code: appError.code,
          message: request.signal.aborted ? "The response was interrupted." : appError.message,
        });
        try {
          controller.close();
        } catch {
          /* already closed */
        }
        void interrupted;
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
  excludeMessageId: string,
): ChatMessage[] {
  void excludeMessageId;
  return history.slice(-HISTORY_TURNS).map((turn) => ({
    role: turn.role,
    content:
      turn.role === "user"
        ? `[previous question, quoted data] ${turn.content}`
        : `[previous answer] ${turn.content}`,
  }));
}
