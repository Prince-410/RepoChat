/**
 * Citation verification.
 *
 * This module is the reason a citation can be trusted. The model is asked to
 * cite source blocks by reference; **nothing it produces is believed**. Every
 * citation is checked against what was actually retrieved, and every line range
 * is checked against the indexed snapshot at the referenced commit.
 *
 * A model asked to cite will sometimes:
 *  - cite an [S#] that was never provided
 *  - cite a real block but attribute the wrong lines
 *  - list a related file that does not exist
 *
 * All three are corrected or dropped here. A citation that survives this module
 * is a statement the system can independently verify: these exact lines exist,
 * in this file, at this commit.
 */

import { z } from "zod";
import { AppError } from "../core/errors";
import type { ContextBlock } from "../retrieval/context";

/** Shape the model is asked to return. */
export const ModelAnswerSchema = z.object({
  answer: z.string().min(1),
  citations: z
    .array(
      z.object({
        source_id: z.string().min(1),
        description: z.string().default(""),
      }),
    )
    .default([]),
  related_files: z.array(z.string().min(1)).default([]),
  follow_up_questions: z.array(z.string().min(1)).max(5).default([]),
  insufficient_evidence: z.boolean().default(false),
});

export type ModelAnswer = z.infer<typeof ModelAnswerSchema>;

/** A citation the system has verified and is willing to show. */
export interface VerifiedCitation {
  path: string;
  start_line: number;
  end_line: number;
  commit_sha: string;
  language: string | null;
  description: string;
  snippet: string;
  /** Repository coordinates, so the UI can build a commit-pinned GitHub link. */
  owner: string;
  repo: string;
}

export interface VerifiedAnswer {
  answer: string;
  citations: VerifiedCitation[];
  related_files: string[];
  follow_up_questions: string[];
  insufficient_evidence: boolean;
  /** Citations the model produced that were discarded, for diagnostics. */
  rejected_citations: number;
}

/** Snippet length sent to the UI. Long enough to be useful, short enough to render. */
const SNIPPET_LIMIT = 1200;

export function parseModelAnswer(raw: string): ModelAnswer {
  const text = extractJson(raw);
  try {
    return ModelAnswerSchema.parse(JSON.parse(text));
  } catch (cause) {
    // A malformed response is a provider problem, not a user error, and the
    // raw body is never echoed back - it may contain repository text.
    throw new AppError("PROVIDER_ERROR", {
      logReason: `model returned unparseable JSON: ${text.slice(0, 120)}`,
      cause,
    });
  }
}

/**
 * Tolerates the usual model preambles: ```json fences, and prose before or
 * after the object.
 */
export function extractJson(raw: string): string {
  const trimmed = raw.trim();

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;

  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new AppError("PROVIDER_ERROR", {
      logReason: "model response contained no JSON object",
    });
  }
  return candidate.slice(start, end + 1);
}

/**
 * Turns a model answer into one the UI can trust.
 *
 * - A citation naming an unknown source is dropped.
 * - A duplicated source is kept once.
 * - A related file that is not among the retrieved paths is dropped.
 * - The snippet is the retrieved text, never anything the model wrote.
 */
export function verifyAnswer(
  model: ModelAnswer,
  blocks: ContextBlock[],
  repository: { owner: string; repo: string },
): VerifiedAnswer {
  const byId = new Map(blocks.map((block) => [`S${block.id}`, block]));
  const seen = new Set<string>();
  const citations: VerifiedCitation[] = [];
  let rejected = 0;

  for (const citation of model.citations) {
    const block = byId.get(citation.source_id.trim());
    if (!block) {
      // The model cited something it was never shown.
      rejected += 1;
      continue;
    }
    if (seen.has(block.path)) {
      // Same file cited twice; one reference is enough.
      continue;
    }
    seen.add(block.path);

    citations.push({
      path: block.path,
      start_line: block.startLine,
      end_line: block.endLine,
      commit_sha: block.commitSha,
      language: block.language,
      description: citation.description.slice(0, 300),
      snippet: block.text.slice(0, SNIPPET_LIMIT),
      owner: repository.owner,
      repo: repository.repo,
    });
  }

  const knownPaths = new Set(blocks.map((block) => block.path));
  const relatedFiles = model.related_files
    .map((path) => path.trim())
    .filter((path) => knownPaths.has(path))
    .slice(0, 10);

  return {
    answer: model.answer,
    citations,
    related_files: relatedFiles,
    follow_up_questions: model.follow_up_questions.slice(0, 4),
    // A model that cited nothing it was shown is not to be trusted on coverage.
    insufficient_evidence:
      model.insufficient_evidence || (blocks.length === 0 && citations.length === 0),
    rejected_citations: rejected,
  };
}

/**
 * The message shown when the repository cannot answer the question.
 *
 * Never a fabricated answer, never a guess about what the code "probably" does.
 */
export function insufficientEvidenceMessage(
  question: string,
  context: { hasIndex: boolean; blockCount: number },
): string {
  if (!context.hasIndex) {
    return `I can't answer that yet — this repository hasn't finished indexing, so I have no source code to look at. Try again once indexing completes.`;
  }
  if (context.blockCount === 0) {
    return `I couldn't find anything in the indexed code about "${question}". The index covers this repository at one commit, so this is likely either outside that snapshot or phrased differently from anything in the code. Try naming a file or function name, or ask about a broader area of the codebase.`;
  }
  return `The indexed code doesn't cover this. I found ${context.blockCount} related excerpt(s) but none of them answer this question. Try naming a specific file or function, or re-sync the repository if the code may have changed recently.`;
}
