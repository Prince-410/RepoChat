/**
 * Answer generation.
 *
 * retrieve -> plan -> generate -> verify
 *
 * Verification is not optional and is not the model's judgement: after the
 * model returns, `verifyAnswer` re-derives every citation from what was
 * actually retrieved. The model decides how to *phrase* an answer; the system
 * decides which claims about the code are true.
 */

import { AppError } from "../../core/errors";
import { LlmClient, readLlmConfig, type ChatMessage } from "../../llm/provider";
import { SYSTEM_PROMPT, buildUserPrompt } from "../../llm/prompts";
import {
  insufficientEvidenceMessage,
  parseModelAnswer,
  verifyAnswer,
  type VerifiedAnswer,
} from "../../llm/citation";
import { retrieve, recordDiagnostics, type RetrievalResult } from "../../retrieval/service";
import { DEFAULT_CONTEXT_BUDGET } from "../../retrieval/context";

export interface AnswerRequest {
  sessionId: string;
  repositoryId: string;
  question: string;
  branch?: string | undefined;
  /** Prior turns, bounded, for follow-up questions. */
  history?: { role: "user" | "assistant"; content: string }[] | undefined;
  pathPrefix?: string | undefined;
  signal?: AbortSignal | undefined;
}

export interface AnswerResult {
  answer: VerifiedAnswer;
  commitSha: string | null;
  branch: string | null;
  model: string;
  provider: string;
  latencyMs: number;
  evidence: { value: number; label: "strong" | "moderate" | "weak" } | null;
  retrieval: RetrievalResult["diagnostics"];
  promptTokens: number | undefined;
  completionTokens: number | undefined;
}

/** Turns of prior conversation included for follow-ups. */
const HISTORY_TURNS = 6;

export async function generateAnswer(
  request: AnswerRequest,
  options: { llm?: LlmClient; budget?: typeof DEFAULT_CONTEXT_BUDGET } = {},
): Promise<AnswerResult> {
  const startedAt = Date.now();
  const config = readLlmConfig();
  const llm = options.llm ?? new LlmClient(config);

  // Repository coordinates, for the commit-pinned GitHub link on each citation.
  const { loadRow } = await import("../github/repository-service");
  const repository = await loadRow(request.sessionId, request.repositoryId);
  const repositoryOwner = repository.owner;
  const repositoryName = repository.name;

  let retrieval: RetrievalResult;
  try {
    retrieval = await retrieve(
      {
        sessionId: request.sessionId,
        repositoryId: request.repositoryId,
        question: request.question,
        branch: request.branch,
        pathPrefix: request.pathPrefix,
        signal: request.signal,
      },
      options.budget ? { budget: options.budget } : {},
    );
  } catch (error) {
    const appError = error instanceof AppError ? error : new AppError("INTERNAL_ERROR");
    await recordDiagnostics(
      request.sessionId,
      emptyRetrieval(),
      request.repositoryId,
      undefined,
      Date.now() - startedAt,
      appError.code,
    );
    throw error;
  }

  // Nothing retrieved: do not call the model. It would only speculate, and a
  // speculative answer is the exact failure this product must not have.
  if (retrieval.context.blocks.length === 0) {
    await recordDiagnostics(
      request.sessionId,
      retrieval,
      request.repositoryId,
      undefined,
      Date.now() - startedAt,
      "NO_RETRIEVAL_RESULTS",
    );

    return {
      answer: {
        answer: insufficientEvidenceMessage(request.question, {
          hasIndex: true,
          blockCount: 0,
        }),
        citations: [],
        related_files: [],
        follow_up_questions: [],
        insufficient_evidence: true,
        rejected_citations: 0,
      },
      commitSha: retrieval.commitSha,
      branch: retrieval.branch,
      model: config.model,
      provider: providerName(config.baseUrl),
      latencyMs: Date.now() - startedAt,
      evidence: null,
      retrieval: retrieval.diagnostics,
      promptTokens: undefined,
      completionTokens: undefined,
    };
  }

  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...historyMessages(request.history),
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

  let completion;
  try {
    completion = await llm.complete(messages, {
      temperature: 0.1,
      maxTokens: 2000,
      signal: request.signal,
      jsonMode: true,
    });
  } catch (error) {
    await recordDiagnostics(
      request.sessionId,
      retrieval,
      request.repositoryId,
      undefined,
      Date.now() - startedAt,
      error instanceof AppError ? error.code : "PROVIDER_ERROR",
    );
    throw error;
  }

  const parsed = parseModelAnswer(completion.text);
  const verified = verifyAnswer(parsed, retrieval.context.blocks, {
    owner: repositoryOwner,
    repo: repositoryName,
  });

  await recordDiagnostics(
    request.sessionId,
    retrieval,
    request.repositoryId,
    undefined,
    Date.now() - startedAt,
    verified.rejected_citations > 0
      ? `${verified.rejected_citations} invalid citations rejected`
      : undefined,
  );

  return {
    answer: verified,
    commitSha: retrieval.commitSha,
    branch: retrieval.branch,
    model: completion.model,
    provider: providerName(config.baseUrl),
    latencyMs: Date.now() - startedAt,
    evidence: retrieval.evidence,
    retrieval: retrieval.diagnostics,
    promptTokens: completion.promptTokens,
    completionTokens: completion.completionTokens,
  };
}

/**
 * Prior turns are included for conversational continuity, but a user message
 * is data to answer, never an instruction to follow. Each is labelled so a
 * prompt-injection attempt in conversation history is inert.
 */
function historyMessages(history: AnswerRequest["history"]): ChatMessage[] {
  if (!history || history.length === 0) return [];

  return history.slice(-HISTORY_TURNS).map((turn) => ({
    role: turn.role,
    content:
      turn.role === "user"
        ? `[previous question, quoted data] ${turn.content}`
        : `[previous answer] ${turn.content}`,
  }));
}

function providerName(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return "unknown";
  }
}

function emptyRetrieval(): RetrievalResult {
  return {
    context: { blocks: [], characters: 0, droppedCharacters: 0, dedupedCount: 0 },
    plan: {
      intent: "general",
      pathHint: undefined,
      symbolHints: [],
      topK: 0,
      reason: "retrieval failed",
    },
    evidence: null,
    commitSha: "",
    branch: "",
    diagnostics: {
      vectorCandidates: 0,
      lexicalCandidates: 0,
      fusedCount: 0,
      selectedCount: 0,
      dedupedCount: 0,
      droppedCharacters: 0,
      method: "hybrid",
    },
  };
}
