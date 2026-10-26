/**
 * Retrieval orchestration.
 *
 * Runs both search methods, fuses them, assembles a bounded context, and
 * records diagnostics. Retrieval never generates an answer - it only decides
 * what evidence the model is allowed to see.
 */

import { getServerEnv } from "../config/env";
import { AppError } from "../core/errors";
import { getDb } from "../db/supabase";
import { assertRepositoryOwnership } from "../core/session";
import { Embedder, readEmbedderConfig } from "../ingestion/embedder";
import {
  assembleContext,
  type AssembledContext,
  type ContextBudget,
  DEFAULT_CONTEXT_BUDGET,
} from "./context";
import { fuse, toEvidenceScore, type FusedChunk, type RetrievedChunk } from "./hybrid";
import { planQuery, type QueryPlan } from "./query-planner";
import { assertBranch } from "../services/github/identifiers";

export interface RetrievalRequest {
  sessionId: string;
  repositoryId: string;
  question: string;
  /**
   * The branch the caller believes it is asking about. Only one branch is
   * indexed per repository, so a different branch is refused rather than
   * silently answered from the wrong snapshot.
   */
  branch?: string | undefined;
  /** Restrict to a path prefix, e.g. when the UI targets one file. */
  pathPrefix?: string | undefined;
  signal?: AbortSignal | undefined;
}

export interface RetrievalResult {
  context: AssembledContext;
  plan: QueryPlan;
  evidence: { value: number; label: "strong" | "moderate" | "weak" } | null;
  commitSha: string;
  branch: string;
  diagnostics: {
    vectorCandidates: number;
    lexicalCandidates: number;
    fusedCount: number;
    selectedCount: number;
    dedupedCount: number;
    droppedCharacters: number;
    method: "hybrid";
  };
}

interface RepositoryRef {
  selected_branch: string | null;
  default_branch: string;
  indexed_commit_sha: string | null;
}

/**
 * Scoped to the indexed commit. A repository with no index is a 409, not an
 * empty result - "nothing found" and "nothing indexed" are different answers.
 */
async function loadIndexedRepository(
  sessionId: string,
  repositoryId: string,
  requestedBranch: string | undefined,
): Promise<RepositoryRef & { branch: string; commitSha: string }> {
  await assertRepositoryOwnership(sessionId, repositoryId);

  const { data, error } = await getDb()
    .from("repositories")
    .select("selected_branch, default_branch, indexed_commit_sha")
    .eq("id", repositoryId)
    .eq("session_id", sessionId)
    .maybeSingle();

  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `load repo failed: ${error.message}` });
  }
  if (!data) throw new AppError("NOT_FOUND", { message: "Repository not found." });

  const row = data as RepositoryRef;
  if (!row.indexed_commit_sha) throw new AppError("REPOSITORY_NOT_INDEXED");

  const indexedBranch = row.selected_branch ?? row.default_branch;
  if (requestedBranch !== undefined) {
    const branch = assertBranch(requestedBranch);
    if (branch !== indexedBranch) {
      // The index holds one branch at a time. Answering from `indexedBranch`
      // when the caller asked for `branch` would attach citations from a
      // different snapshot, which is exactly the kind of false provenance this
      // service must never produce.
      throw new AppError("CONFLICT", {
        message: "That branch is not the indexed branch for this repository.",
        logReason: `requested branch ${branch} but indexed branch is ${indexedBranch}`,
      });
    }
  }

  return {
    ...row,
    branch: indexedBranch,
    commitSha: row.indexed_commit_sha,
  };
}

interface ChunkRow {
  id: string;
  file_id: string;
  path: string;
  language: string | null;
  start_line: number;
  end_line: number;
  symbol_name: string | null;
  symbol_kind: string | null;
  text: string;
  commit_sha: string;
  similarity: number;
}

export async function retrieve(
  request: RetrievalRequest,
  options: { budget?: ContextBudget; embedder?: Embedder } = {},
): Promise<RetrievalResult> {
  const repository = await loadIndexedRepository(
    request.sessionId,
    request.repositoryId,
    request.branch,
  );
  const plan = planQuery(request.question);

  const pathPrefix = request.pathPrefix ?? plan.pathHint ?? undefined;
  const embedder = options.embedder ?? new Embedder(readEmbedderConfig());

  // Both methods run: agreement between them is the strongest signal available,
  // and skipping the lexical pass on a "semantic" question would silently give
  // up exact identifier matches.
  const scope: SearchScope = {
    sessionId: request.sessionId,
    repositoryId: request.repositoryId,
    branch: repository.branch,
    commitSha: repository.commitSha,
  };

  const [vectorResults, lexicalResults] = await Promise.all([
    vectorSearch(request, scope, plan, pathPrefix, embedder),
    lexicalSearch(request, scope, pathPrefix, plan.topK),
  ]);

  const fused = fuse(vectorResults, lexicalResults, { topK: plan.topK });
  const context = assembleContext(fused, options.budget ?? DEFAULT_CONTEXT_BUDGET);
  const evidence = toEvidenceScore(fused);

  return {
    context,
    plan,
    evidence,
    commitSha: repository.commitSha,
    branch: repository.branch,
    diagnostics: {
      vectorCandidates: vectorResults.length,
      lexicalCandidates: lexicalResults.length,
      fusedCount: fused.length,
      selectedCount: context.blocks.length,
      dedupedCount: context.dedupedCount,
      droppedCharacters: context.droppedCharacters,
      method: "hybrid",
    },
  };
}

interface SearchScope {
  sessionId: string;
  repositoryId: string;
  branch: string;
  commitSha: string;
}

async function vectorSearch(
  request: RetrievalRequest,
  repository: SearchScope,
  plan: QueryPlan,
  pathPrefix: string | undefined,
  embedder: Embedder,
): Promise<RetrievedChunk[]> {
  const vectors = await embedder.embedAll([request.question], request.signal);
  const embedding = vectors[0];
  if (!embedding) return [];

  const { data, error } = await getDb().rpc("fn_match_chunks", {
    p_session_id: request.sessionId,
    p_repository_id: request.repositoryId,
    p_branch: repository.branch,
    p_commit_sha: repository.commitSha,
    // PostgREST needs the pgvector literal form.
    p_embedding: `[${embedding.join(",")}]`,
    p_top_k: plan.topK,
    p_path_prefix: pathPrefix ?? null,
  });

  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `vector search failed: ${error.message}`,
    });
  }

  return ((data ?? []) as ChunkRow[]).map(toRetrievedChunk);
}

async function lexicalSearch(
  request: RetrievalRequest,
  repository: SearchScope,
  pathPrefix: string | undefined,
  topK: number,
): Promise<RetrievedChunk[]> {
  const { data, error } = await getDb().rpc("fn_search_chunks_lexical", {
    p_session_id: request.sessionId,
    p_repository_id: request.repositoryId,
    p_branch: repository.branch,
    p_commit_sha: repository.commitSha,
    p_query: request.question,
    p_top_k: topK,
    p_path_prefix: pathPrefix ?? null,
  });

  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `lexical search failed: ${error.message}`,
    });
  }

  return ((data ?? []) as ChunkRow[]).map(toRetrievedChunk);
}

function toRetrievedChunk(row: ChunkRow): RetrievedChunk {
  return {
    id: row.id,
    fileId: row.file_id,
    path: row.path,
    language: row.language,
    startLine: row.start_line,
    endLine: row.end_line,
    symbolName: row.symbol_name,
    symbolKind: row.symbol_kind,
    text: row.text,
    commitSha: row.commit_sha,
    rawScore: Number(row.similarity ?? 0),
    methods: [],
  };
}

/**
 * Records retrieval diagnostics without storing any retrieved source text -
 * identifiers and counts only, so private code is not duplicated into a second
 * table.
 */
export async function recordDiagnostics(
  sessionId: string,
  result: RetrievalResult,
  repositoryId: string,
  messageId: string | undefined,
  latencyMs: number,
  failureReason?: string,
): Promise<void> {
  try {
    await getDb()
      .from("retrieval_diagnostics")
      .insert({
        session_id: sessionId,
        repository_id: repositoryId,
        message_id: messageId ?? null,
        method: result.diagnostics.method,
        candidate_count: result.diagnostics.vectorCandidates + result.diagnostics.lexicalCandidates,
        selected_count: result.diagnostics.selectedCount,
        selected_chunk_ids: result.context.blocks.map((block) => block.chunkId),
        model: null,
        latency_ms: Math.round(latencyMs),
        failure_reason: failureReason ?? null,
      });
  } catch {
    // Diagnostics must never break an answer.
  }
}

export { getServerEnv };
export type { FusedChunk };
