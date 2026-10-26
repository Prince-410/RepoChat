/**
 * Repository ingestion.
 *
 * Flow for a full index:
 *   resolve commit -> fetch recursive tree -> filter paths -> fetch blobs ->
 *   detect binary -> chunk -> embed in batches -> upsert files and chunks
 *
 * Flow for a sync: identical, except `content_hash` decides per file whether it
 * is fetched at all. An unchanged file keeps its existing chunks and vector, so
 * a one-line change costs one blob fetch and one embedding batch rather than a
 * re-index of the repository.
 *
 * Two invariants this module exists to protect:
 *
 *  1. **Everything is stamped with the commit SHA that produced it.** A citation
 *     can therefore always be resolved against the exact source it came from,
 *     even after the branch moves on.
 *  2. **Repository content is data, never instructions.** Nothing here executes,
 *     evaluates, or interpolates file content into a command. Content is only
 *     decoded, measured, chunked and embedded.
 */

import { getServerEnv } from "../config/env";
import { AppError, isAppError } from "../core/errors";
import { logger } from "../core/logger";
import { getDb } from "../db/supabase";
import { GitHubClient, type GitHubTreeEntry } from "../services/github/client";
import { requireRepositoryToken } from "../services/github/connection-service";
import { assertBranch } from "../services/github/identifiers";
import {
  BINARY_SNIFF_BYTES,
  looksBinary,
  shouldIndexPath,
  stripBom,
  type SkipReason,
} from "./file-filter";
import { detectLanguage } from "./language";
import { chunkFile, CHUNKER_VERSION, type Chunk } from "./chunker";
import { Embedder, readEmbedderConfig, toVectorLiteral } from "./embedder";

export interface IndexTarget {
  repositoryId: string;
  sessionId: string;
  /**
   * Account that owns the repository. Indexing uses this account's credential
   * even when another account is active, so a switch cannot swap identities
   * mid-index.
   */
  connectionId?: string | null;
  owner: string;
  repo: string;
  branch: string;
  /** When true, every file is re-fetched even if its hash is unchanged. */
  fullRebuild: boolean;
  /**
   * Kept from stored state so a sync cannot be started against a repository
   * whose visibility changed without a fresh GitHub read. Indexing uses only
   * the session's own credential; the visibility informs diagnostics and
   * future checks, never a token choice.
   */
  visibility: "public" | "private" | "internal";
}

export interface IndexProgress {
  step: string;
  progressPercent: number;
  filesDiscovered: number;
  filesProcessed: number;
  filesSkipped: number;
  filesFailed: number;
  chunksCreated: number;
}

export interface IndexOutcome extends IndexProgress {
  commitSha: string;
  filesRemoved: number;
  filesReused: number;
  linesIndexed: number;
  bytesIndexed: number;
  truncated: boolean;
}

interface ExistingFile {
  id: string;
  contentHash: string;
}

/**
 * Splits the tree into files that must be fetched and files whose stored chunks
 * can be reused.
 *
 * GitHub's tree entry carries the git blob SHA, which is a content hash of the
 * exact bytes. The stored `content_hash` is the same value for files indexed by
 * this version, so an unchanged blob can be recognised without downloading it.
 * A `full_rebuild` deliberately bypasses reuse.
 */
export function selectIncrementalWork<T extends { entry: { sha: string }; path: string }>(
  selected: T[],
  existing: Map<string, ExistingFile>,
  fullRebuild: boolean,
): { toProcess: T[]; reused: { item: T; fileId: string }[] } {
  if (fullRebuild) {
    return { toProcess: [...selected], reused: [] };
  }

  const toProcess: T[] = [];
  const reused: { item: T; fileId: string }[] = [];
  for (const item of selected) {
    const previous = existing.get(item.path);
    if (previous && previous.contentHash === item.entry.sha) {
      reused.push({ item, fileId: previous.id });
    } else {
      toProcess.push(item);
    }
  }
  return { toProcess, reused };
}

/**
 * Counts source lines the same way the chunker does: a trailing newline ends
 * the last line, it does not start an empty extra one. Without this, every
 * newline-terminated file reports one more line than the file endpoint can
 * return, inflating `lines_indexed`.
 */
export function countSourceLines(text: string): number {
  if (text.length === 0) return 0;
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

export interface IndexerDeps {
  github?: GitHubClient;
  embedder?: Embedder;
  onProgress?: (progress: IndexProgress) => void | Promise<void>;
  signal?: AbortSignal;
}

interface PreparedChunk {
  path: string;
  language: string | undefined;
  contentHash: string;
  sizeBytes: number;
  lineCount: number;
  chunks: Chunk[];
}

function decodeBase64(value: string): Uint8Array {
  const normalized = value.replace(/\s+/g, "");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/**
 * GitHub's tree entry `sha` is the git blob SHA: SHA-1 over
 * `blob <length>\0<bytes>`. Recomputing it proves the fetched content is the
 * object the tree named, not a truncated or substituted response.
 */
async function gitBlobSha(bytes: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${bytes.length}\u0000`);
  const payload = new Uint8Array(header.length + bytes.length);
  payload.set(header, 0);
  payload.set(bytes, header.length);
  const digest = await crypto.subtle.digest("SHA-1", payload);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function indexRepository(
  target: IndexTarget,
  deps: IndexerDeps = {},
): Promise<IndexOutcome> {
  const env = getServerEnv();
  const github = deps.github ?? new GitHubClient();
  const embedder = deps.embedder ?? new Embedder(readEmbedderConfig());

  const branch = assertBranch(target.branch);
  const progress: IndexProgress = {
    step: "resolving commit",
    progressPercent: 0,
    filesDiscovered: 0,
    filesProcessed: 0,
    filesSkipped: 0,
    filesFailed: 0,
    chunksCreated: 0,
  };
  const report = async (step: string) => {
    progress.step = step;
    await deps.onProgress?.({ ...progress });
  };

  // Only the session's own credential is used, resolved through the repository
  // that owns the job - never whichever account happens to be active now. A
  // missing or invalid credential fails closed; an unauthenticated run (60
  // requests/hour against GitHub, or none against a private repository) is not
  // an acceptable degrading of an indexing job.
  const token = await requireRepositoryToken({
    session_id: target.sessionId,
    connection_id: target.connectionId ?? null,
  });

  await report("resolving commit");
  const commitSha = await github.getBranchCommitSha(target.owner, target.repo, branch, { token });

  await report("reading repository tree");
  const treeResponse = await github.getTree(target.owner, target.repo, commitSha, { token });
  const tree = treeResponse.data;
  if (!tree) {
    throw new AppError("GITHUB_REPO_NOT_FOUND", { logReason: "tree not returned" });
  }
  if (tree.truncated) {
    // Indexing a partial tree and reporting success would be worse than failing:
    // the user would get confidently wrong answers about missing code.
    throw new AppError("VALIDATION_FAILED", {
      message: "This repository is too large to index completely.",
      logReason: "GitHub truncated the git tree",
    });
  }

  const limits = {
    maxFileBytes: env.MAX_FILE_BYTES,
  };

  // --- decide what to index, before any network cost beyond the tree ---------
  const selected: { entry: GitHubTreeEntry; path: string }[] = [];
  const skipCounts = new Map<SkipReason, number>();
  for (const entry of tree.tree) {
    if (entry.type !== "blob") continue;
    const verdict = shouldIndexPath(entry.path, entry.size, limits);
    if (verdict.include) {
      selected.push({ entry, path: entry.path });
    } else if (verdict.reason) {
      skipCounts.set(verdict.reason, (skipCounts.get(verdict.reason) ?? 0) + 1);
    }
  }
  progress.filesDiscovered = selected.length;
  progress.filesSkipped = [...skipCounts.values()].reduce((a, b) => a + b, 0);

  if (selected.length > env.MAX_REPOSITORY_FILES) {
    throw new AppError("VALIDATION_FAILED", {
      message: `This repository has more files than the configured limit (${env.MAX_REPOSITORY_FILES}).`,
      logReason: `tree has ${selected.length} indexable files`,
    });
  }

  // --- sync: reuse unchanged files ------------------------------------------
  const existing = target.fullRebuild
    ? new Map<string, ExistingFile>()
    : await loadExistingHashes(target.repositoryId, branch);
  const { toProcess, reused } = selectIncrementalWork(selected, existing, target.fullRebuild);
  const filesReused = reused.length;

  // --- fetch, chunk ---------------------------------------------------------
  const prepared: PreparedChunk[] = [];
  let totalBytes = 0;

  for (let i = 0; i < toProcess.length; i += 1) {
    if (deps.signal?.aborted) {
      throw new AppError("STREAM_INTERRUPTED", {
        message: "Indexing was cancelled.",
        logReason: "indexing aborted by signal",
      });
    }

    const { entry, path } = toProcess[i] as (typeof toProcess)[number];
    progress.progressPercent = Math.floor((i / Math.max(toProcess.length, 1)) * 70);
    if (i % 10 === 0) await report(`fetching file ${i + 1} of ${toProcess.length}`);

    try {
      const blobResponse = await github.getBlob(target.owner, target.repo, entry.sha, { token });
      const blob = blobResponse.data;
      if (!blob) {
        progress.filesSkipped += 1;
        continue;
      }

      const bytes =
        blob.encoding === "base64"
          ? decodeBase64(blob.content)
          : new TextEncoder().encode(blob.content);

      const actualSha = await gitBlobSha(bytes);
      if (actualSha !== entry.sha) {
        throw new AppError("INTERNAL_ERROR", {
          logReason: `blob content hash did not match the tree entry for ${path}`,
        });
      }

      if (bytes.length > limits.maxFileBytes) {
        progress.filesSkipped += 1;
        continue;
      }
      // Binary detection before parsing, on a prefix only.
      if (looksBinary(bytes.subarray(0, BINARY_SNIFF_BYTES))) {
        progress.filesSkipped += 1;
        continue;
      }

      const text = stripBom(bytesToText(bytes));
      if (text.trim().length === 0) {
        progress.filesSkipped += 1;
        continue;
      }

      totalBytes += bytes.length;
      if (totalBytes > env.MAX_REPOSITORY_BYTES) {
        throw new AppError("VALIDATION_FAILED", {
          message: "This repository exceeds the configured size limit.",
          logReason: `bytes exceeded ${env.MAX_REPOSITORY_BYTES}`,
        });
      }

      const language = detectLanguage(path);
      const chunks = chunkFile(
        text,
        { maxLines: env.MAX_CHUNK_LINES, maxBytes: env.MAX_CHUNK_BYTES, overlapLines: 12 },
        language,
      );
      if (chunks.length === 0) {
        progress.filesSkipped += 1;
        continue;
      }

      progress.filesProcessed += 1;
      progress.chunksCreated += chunks.length;

      prepared.push({
        path,
        language,
        // The git blob SHA is content-addressed and was just verified against
        // the fetched bytes, so it is the value a later sync can compare with
        // the tree without downloading the file again.
        contentHash: entry.sha,
        sizeBytes: bytes.length,
        lineCount: countSourceLines(text),
        chunks,
      });
    } catch (error) {
      // A blob that disappeared between the tree read and the fetch is stale
      // metadata, not a reason to abandon the repository. Anything else -
      // rate limiting, permission, timeout, provider failure - must abort so
      // the job is retried instead of being recorded as a successful partial
      // index.
      if (isAppError(error) && error.code === "GITHUB_REPO_NOT_FOUND") {
        progress.filesFailed += 1;
        logger.warn("indexer.file_missing", {
          repositoryId: target.repositoryId,
          logReason: error.logReason ?? "blob not found",
        });
        continue;
      }
      throw error;
    }
  }

  // If every selected file failed, writing an empty snapshot and reporting
  // success would erase a previously good index while telling the user it was
  // refreshed. A repository with only intentionally skipped files (empty or
  // binary) is different and still completes.
  if (prepared.length === 0 && reused.length === 0 && progress.filesFailed > 0) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `all ${progress.filesFailed} selected files failed to fetch`,
    });
  }

  // --- embed ----------------------------------------------------------------
  await report("embedding chunks");

  const flatChunks = prepared.flatMap((file) =>
    file.chunks.map((chunk) => ({ file, chunk, text: chunk.text })),
  );

  const vectors: number[][] = [];
  const EMBED_BATCH = 64;
  for (let i = 0; i < flatChunks.length; i += EMBED_BATCH) {
    if (deps.signal?.aborted) {
      throw new AppError("STREAM_INTERRUPTED", {
        message: "Indexing was cancelled.",
        logReason: "embedding aborted by signal",
      });
    }
    const slice = flatChunks.slice(i, i + EMBED_BATCH);
    progress.progressPercent = 70 + Math.floor((i / Math.max(flatChunks.length, 1)) * 25);
    await report(`embedding ${i + 1} of ${flatChunks.length}`);

    vectors.push(
      ...(await embedder.embedAll(
        slice.map((item) => item.text),
        deps.signal,
      )),
    );
  }

  // --- persist --------------------------------------------------------------
  progress.progressPercent = 96;
  await report("writing index");

  // Only files actually present in the new snapshot may be kept. A selected
  // path that was skipped as empty/binary, or whose blob disappeared, must not
  // preserve its old content just because its path is still in the tree.
  const filesRemoved = await deleteStaleFiles(target.repositoryId, branch, [
    ...reused.map((item) => item.item.path),
    ...prepared.map((file) => file.path),
  ]);

  // Unchanged files keep their chunks and vectors, but the snapshot moved to a
  // new commit. Their rows - including every chunk - must be stamped with that
  // commit or retrieval scoped to the new commit cannot see them.
  await updateReusedFiles(target.repositoryId, branch, commitSha, reused);

  await writeChunks({
    target,
    commitSha,
    branch,
    embedder,
    prepared,
    flatChunks,
    vectors,
  });

  // Report what the snapshot actually contains, not just what this run
  // fetched. Reused files count toward the repository's totals.
  const totals = await readSnapshotTotals(target.repositoryId, branch, commitSha);
  progress.filesProcessed = totals.files;
  progress.chunksCreated = totals.chunks;
  progress.progressPercent = 100;
  await report("complete");

  return {
    ...progress,
    commitSha,
    filesRemoved,
    filesReused,
    linesIndexed: totals.lines,
    bytesIndexed: totals.bytes,
    truncated: false,
  };
}

async function loadExistingHashes(
  repositoryId: string,
  branch: string,
): Promise<Map<string, ExistingFile>> {
  const { data } = await getDb()
    .from("code_files")
    .select("id, path, content_hash")
    .eq("repository_id", repositoryId)
    .eq("branch", branch);

  const map = new Map<string, ExistingFile>();
  for (const row of (data ?? []) as { id: string; path: string; content_hash: string }[]) {
    map.set(row.path, { id: row.id, contentHash: row.content_hash });
  }
  return map;
}

/** Stamps reused file and chunk rows with the commit that now owns them. */
async function updateReusedFiles(
  repositoryId: string,
  branch: string,
  commitSha: string,
  reused: { item: { path: string }; fileId: string }[],
): Promise<void> {
  if (reused.length === 0) return;
  const db = getDb();
  const BATCH = 100;

  for (let i = 0; i < reused.length; i += BATCH) {
    const ids = reused.slice(i, i + BATCH).map((entry) => entry.fileId);
    const files = await db
      .from("code_files")
      .update({ commit_sha: commitSha })
      .in("id", ids)
      .eq("repository_id", repositoryId)
      .eq("branch", branch);
    if (files.error) {
      throw new AppError("INTERNAL_ERROR", {
        logReason: `reused file stamp failed: ${files.error.message}`,
      });
    }

    const chunks = await db
      .from("code_chunks")
      .update({ commit_sha: commitSha })
      .in("file_id", ids);
    if (chunks.error) {
      throw new AppError("INTERNAL_ERROR", {
        logReason: `reused chunk stamp failed: ${chunks.error.message}`,
      });
    }
  }
}

async function readSnapshotTotals(
  repositoryId: string,
  branch: string,
  commitSha: string,
): Promise<{ files: number; chunks: number; lines: number; bytes: number }> {
  const db = getDb();
  const [filesResult, chunksResult] = await Promise.all([
    db
      .from("code_files")
      .select("line_count, size_bytes", { count: "exact" })
      .eq("repository_id", repositoryId)
      .eq("branch", branch)
      .eq("commit_sha", commitSha),
    db
      .from("code_chunks")
      .select("id", { count: "exact", head: true })
      .eq("repository_id", repositoryId)
      .eq("branch", branch)
      .eq("commit_sha", commitSha),
  ]);

  if (filesResult.error || chunksResult.error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `snapshot totals failed: ${
        filesResult.error?.message ?? chunksResult.error?.message ?? "unknown"
      }`,
    });
  }

  const rows = (filesResult.data ?? []) as { line_count: number; size_bytes: number }[];
  return {
    files: filesResult.count ?? rows.length,
    chunks: chunksResult.count ?? 0,
    lines: rows.reduce((total, row) => total + (row.line_count ?? 0), 0),
    bytes: rows.reduce((total, row) => total + (row.size_bytes ?? 0), 0),
  };
}

/** Removes indexed files that no longer exist in the tree. */
async function deleteStaleFiles(
  repositoryId: string,
  branch: string,
  presentPaths: string[],
): Promise<number> {
  const db = getDb();
  const { data, error } = await db
    .from("code_files")
    .select("id, path")
    .eq("repository_id", repositoryId)
    .eq("branch", branch);

  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `stale file lookup failed: ${error.message}`,
    });
  }

  const present = new Set(presentPaths);
  const stale = ((data ?? []) as { id: string; path: string }[]).filter(
    (row) => !present.has(row.path),
  );
  if (stale.length === 0) return 0;

  for (const row of stale) {
    // Chunks cascade from the file row.
    const removed = await db.from("code_files").delete().eq("id", row.id);
    if (removed.error) {
      throw new AppError("INTERNAL_ERROR", {
        logReason: `stale file delete failed: ${removed.error.message}`,
      });
    }
  }
  return stale.length;
}

interface WriteArgs {
  target: IndexTarget;
  commitSha: string;
  branch: string;
  embedder: Embedder;
  prepared: PreparedChunk[];
  flatChunks: { file: PreparedChunk; chunk: Chunk; text: string }[];
  vectors: number[][];
}

async function writeChunks(args: WriteArgs): Promise<number> {
  const { target, commitSha, branch, embedder, prepared, flatChunks, vectors } = args;
  const db = getDb();
  let written = 0;

  for (const file of prepared) {
    const fileRow = await db
      .from("code_files")
      .upsert(
        {
          repository_id: target.repositoryId,
          branch,
          commit_sha: commitSha,
          path: file.path,
          language: file.language ?? null,
          size_bytes: file.sizeBytes,
          line_count: file.lineCount,
          content_hash: file.contentHash,
          symbol_count: file.chunks.filter((c) => c.symbolName !== null).length,
          parser_version: CHUNKER_VERSION,
        },
        { onConflict: "repository_id,branch,path" },
      )
      .select("id")
      .single();

    const fileId = (fileRow.data as { id: string } | null)?.id;
    if (fileRow.error || !fileId) {
      throw new AppError("INTERNAL_ERROR", {
        logReason: `file write failed: ${fileRow.error?.message ?? "no row returned"}`,
      });
    }

    // Replace this file's chunks wholesale: content changed, so every chunk and
    // its vector are stale. Other files are untouched.
    const removed = await db.from("code_chunks").delete().eq("file_id", fileId);
    if (removed.error) {
      throw new AppError("INTERNAL_ERROR", {
        logReason: `old chunk delete failed: ${removed.error.message}`,
      });
    }

    const baseIndex = flatChunks.findIndex((item) => item.file === file);
    if (baseIndex === -1) {
      throw new AppError("INTERNAL_ERROR", { logReason: "chunk/vector index is inconsistent" });
    }
    for (let i = 0; i < file.chunks.length; i += 1) {
      const chunk = file.chunks[i] as Chunk;
      const vector = vectors[baseIndex + i];
      if (!vector) {
        throw new AppError("INTERNAL_ERROR", { logReason: "missing embedding for chunk" });
      }

      const { error } = await db.from("code_chunks").insert({
        file_id: fileId,
        repository_id: target.repositoryId,
        session_id: target.sessionId,
        branch,
        commit_sha: commitSha,
        path: file.path,
        language: file.language ?? null,
        chunk_index: chunk.chunkIndex,
        start_line: chunk.startLine,
        end_line: chunk.endLine,
        symbol_name: chunk.symbolName,
        symbol_kind: chunk.symbolKind,
        text: chunk.text,
        embedding: toVectorLiteral(vector),
        embedding_model: embedder.model,
        embedding_version: embedder.version,
        chunker_version: CHUNKER_VERSION,
      });
      if (error) {
        // The file row already carries the new content hash. Leaving it behind
        // would make the next incremental sync reuse a file whose chunks are
        // missing, so remove it and let the retry refetch from scratch.
        await db.from("code_files").delete().eq("id", fileId);
        throw new AppError("INTERNAL_ERROR", {
          logReason: `chunk write failed: ${error.message}`,
        });
      }
      written += 1;
    }
  }

  return written;
}
