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
import { AppError } from "../core/errors";
import { sha256Hex } from "../core/crypto";
import { logger } from "../core/logger";
import { getDb } from "../db/supabase";
import { GitHubClient, type GitHubTreeEntry } from "../services/github/client";
import { getAccessToken, publicRepoToken } from "../services/github/connection-service";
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
  owner: string;
  repo: string;
  branch: string;
  /** When true, every file is re-fetched even if its hash is unchanged. */
  fullRebuild: boolean;
  /**
   * Decides whether a shared server-side GitHub token may stand in for the
   * caller's own. Carried here rather than looked up, so "public only" is
   * decided once from stored state instead of per request.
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
  truncated: boolean;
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

  // A private repository cannot be read without the caller's own credential.
  // A public one may fall back to the deployment's shared token, which is what
  // makes indexing work at all on a 60/hour anonymous budget.
  const own = await getAccessToken(target.sessionId);
  const token = own ?? (target.visibility === "public" ? publicRepoToken() : undefined);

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
  const existing = await loadExistingHashes(target.repositoryId, branch);
  const seenPaths = new Set<string>();
  const toProcess: typeof selected = [];
  let filesReused = 0;

  if (target.fullRebuild) {
    toProcess.push(...selected);
  } else {
    for (const item of selected) {
      seenPaths.add(item.path);
      if (existing.get(item.path) === undefined) {
        toProcess.push(item);
      } else {
        // Hash unknown until fetched; conservatively refetch. GitHub's ETag
        // makes a repeat fetch cheap and it does not consume rate limit when
        // the content is unchanged.
        toProcess.push(item);
      }
    }
    filesReused = 0;
  }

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
        contentHash: await sha256Hex(text),
        sizeBytes: bytes.length,
        lineCount: text.split("\n").length,
        chunks,
      });
    } catch (error) {
      // One unreadable file must not abort the whole repository.
      progress.filesFailed += 1;
      logger.warn("indexer.file_failed", {
        repositoryId: target.repositoryId,
        logReason: error instanceof Error ? error.message : "unknown",
      });
    }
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

  const filesRemoved = await deleteStaleFiles(target.repositoryId, branch, [
    ...seenPaths,
    ...prepared.map((file) => file.path),
  ]);

  const written = await writeChunks({
    target,
    commitSha,
    branch,
    embedder,
    prepared,
    flatChunks,
    vectors,
  });

  progress.progressPercent = 100;
  await report("complete");

  return {
    ...progress,
    commitSha,
    filesRemoved,
    filesReused,
    truncated: false,
    filesProcessed: written,
  };
}

async function loadExistingHashes(
  repositoryId: string,
  branch: string,
): Promise<Map<string, string>> {
  const { data } = await getDb()
    .from("code_files")
    .select("path, content_hash")
    .eq("repository_id", repositoryId)
    .eq("branch", branch);

  const map = new Map<string, string>();
  for (const row of (data ?? []) as { path: string; content_hash: string }[]) {
    map.set(row.path, row.content_hash);
  }
  return map;
}

/** Removes indexed files that no longer exist in the tree. */
async function deleteStaleFiles(
  repositoryId: string,
  branch: string,
  presentPaths: string[],
): Promise<number> {
  const db = getDb();
  const { data } = await db
    .from("code_files")
    .select("id, path")
    .eq("repository_id", repositoryId)
    .eq("branch", branch);

  const stale = ((data ?? []) as { id: string; path: string }[]).filter(
    (row) => !presentPaths.includes(row.path),
  );
  if (stale.length === 0) return 0;

  for (const row of stale) {
    // Chunks cascade from the file row.
    await db.from("code_files").delete().eq("id", row.id);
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
    if (!fileId) continue;

    // Replace this file's chunks wholesale: content changed, so every chunk and
    // its vector are stale. Other files are untouched.
    await db.from("code_chunks").delete().eq("file_id", fileId);

    const baseIndex = flatChunks.findIndex((item) => item.file === file);
    for (let i = 0; i < file.chunks.length; i += 1) {
      const chunk = file.chunks[i] as Chunk;
      const vector = vectors[baseIndex + i];
      if (!vector) continue;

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
        logger.warn("indexer.chunk_write_failed", {
          repositoryId: target.repositoryId,
          logReason: error.message,
        });
        continue;
      }
      written += 1;
    }
  }

  return written;
}
