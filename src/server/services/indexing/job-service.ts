/**
 * Index job lifecycle.
 *
 * Jobs are rows in `index_jobs`, claimed atomically by `fn_claim_index_jobs`.
 * A partial unique index makes a second concurrent job for the same repository
 * impossible at the database level, so "double-click Sync" cannot start two
 * ingests of one repository.
 */

import { AppError } from "../../core/errors";
import { logger } from "../../core/logger";
import { getDb, requireOk } from "../../db/supabase";
import { assertRepositoryOwnership } from "../../core/session";
import { assertBranch } from "../github/identifiers";
import { loadRow } from "../github/repository-service";

export interface IndexJobRow {
  id: string;
  repository_id: string;
  session_id: string;
  branch: string;
  target_commit_sha: string | null;
  full_rebuild: boolean;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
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

export function toJobResponse(row: IndexJobRow) {
  return {
    id: row.id,
    repository_id: row.repository_id,
    branch: row.branch,
    target_commit_sha: row.target_commit_sha,
    status: row.status,
    step: row.step,
    progress_percent: row.progress_percent,
    files_discovered: row.files_discovered,
    files_processed: row.files_processed,
    files_skipped: row.files_skipped,
    files_failed: row.files_failed,
    chunks_created: row.chunks_created,
    attempt: row.attempt,
    error_code: row.error_code,
    error_summary: row.error_summary,
    queued_at: row.queued_at,
    finished_at: row.finished_at,
  };
}

export interface EnqueueOptions {
  sessionId: string;
  repositoryId: string;
  branch: string | undefined;
  fullRebuild: boolean;
}

/**
 * Creates a job for a repository, or returns the one already running.
 *
 * Idempotent by design: the UI can call this freely without risking a
 * duplicate ingest.
 */
export async function enqueueIndexJob(options: EnqueueOptions): Promise<IndexJobRow> {
  const repository = await loadRow(options.sessionId, options.repositoryId);

  const requested = options.branch ?? repository.selected_branch ?? repository.default_branch;
  if (!requested) {
    throw new AppError("BAD_REQUEST", { message: "No branch selected for this repository." });
  }
  // Branch names reach a GitHub API path and a database column. Validate them
  // here as well as in the route schema, so every caller of this service - the
  // webhook included - gets the same rule.
  const branch = assertBranch(requested);

  const { data: active } = await getDb()
    .from("index_jobs")
    .select("*")
    .eq("repository_id", options.repositoryId)
    .in("status", ["queued", "running"])
    .maybeSingle();

  if (active) return active as unknown as IndexJobRow;

  const created = requireOk(
    await getDb()
      .from("index_jobs")
      .insert({
        repository_id: options.repositoryId,
        session_id: options.sessionId,
        branch,
        full_rebuild: options.fullRebuild,
        status: "queued",
      })
      .select("*")
      .single(),
    "enqueue index job",
  );

  await markRepository(options.repositoryId, {
    status: "queued",
    status_message: "Waiting to start indexing.",
    last_error_code: null,
    selected_branch: branch,
  });

  return created as unknown as IndexJobRow;
}

export async function getJob(
  sessionId: string,
  repositoryId: string,
  jobId: string,
): Promise<IndexJobRow> {
  await assertRepositoryOwnership(sessionId, repositoryId);

  const { data, error } = await getDb()
    .from("index_jobs")
    .select("*")
    .eq("id", jobId)
    .eq("repository_id", repositoryId)
    .maybeSingle();

  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `load job failed: ${error.message}` });
  }
  if (!data) throw new AppError("JOB_NOT_FOUND");
  return data as unknown as IndexJobRow;
}

/**
 * Releases jobs whose worker heartbeats stopped.
 *
 * `fn_claim_index_jobs` only claims `queued` rows, so a process that dies while
 * a job is `running` leaves it stranded forever unless this runs first. The
 * database function returns the job to `queued` with `JOB_WORKER_LOST`, and is
 * safe to call repeatedly.
 */
export async function recoverStaleJobs(staleSeconds = 600): Promise<number> {
  const { data, error } = await getDb().rpc("fn_fail_stale_jobs", {
    p_stale_seconds: staleSeconds,
  });
  if (error) {
    // Recovery is best-effort: a failure here must not stop fresh jobs from
    // being claimed. It is logged rather than swallowed entirely.
    logger.warn("index_worker.stale_recovery_failed", { logReason: error.message });
    return 0;
  }
  return typeof data === "number" ? data : 0;
}

/** Atomically claims up to `limit` queued jobs for this worker. */
export async function claimJobs(limit: number): Promise<IndexJobRow[]> {
  const { data, error } = await getDb().rpc("fn_claim_index_jobs", { p_limit: limit });
  if (error) {
    throw new AppError("INTERNAL_ERROR", { logReason: `claim jobs failed: ${error.message}` });
  }
  return (data ?? []) as IndexJobRow[];
}

export interface ProgressUpdate {
  step: string;
  progressPercent: number;
  filesDiscovered?: number;
  filesProcessed?: number;
  filesSkipped?: number;
  filesFailed?: number;
  chunksCreated?: number;
}

export async function updateJobProgress(jobId: string, update: ProgressUpdate): Promise<void> {
  const db = getDb();
  const patch: Record<string, unknown> = {
    step: update.step,
    progress_percent: Math.max(0, Math.min(100, Math.round(update.progressPercent))),
    // Heartbeat: a large repository can legitimately index for longer than the
    // stale threshold, so every progress write renews the lock. Without this,
    // recovery would requeue a job that is still working and index it twice.
    locked_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (update.filesDiscovered !== undefined) patch["files_discovered"] = update.filesDiscovered;
  if (update.filesProcessed !== undefined) patch["files_processed"] = update.filesProcessed;
  if (update.filesSkipped !== undefined) patch["files_skipped"] = update.filesSkipped;
  if (update.filesFailed !== undefined) patch["files_failed"] = update.filesFailed;
  if (update.chunksCreated !== undefined) patch["chunks_created"] = update.chunksCreated;

  await db.from("index_jobs").update(patch).eq("id", jobId);
}

export async function completeJob(
  jobId: string,
  repositoryId: string,
  result: {
    commitSha: string;
    filesIndexed: number;
    chunksCreated: number;
    linesIndexed: number;
    bytesIndexed: number;
  },
): Promise<void> {
  const db = getDb();
  await db
    .from("index_jobs")
    .update({
      status: "succeeded",
      step: "complete",
      progress_percent: 100,
      finished_at: new Date().toISOString(),
      error_code: null,
      error_summary: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);

  await db
    .from("repositories")
    .update({
      status: "ready",
      status_message: null,
      last_error_code: null,
      last_sync_at: new Date().toISOString(),
      indexed_commit_sha: result.commitSha,
      files_indexed: result.filesIndexed,
      chunks_indexed: result.chunksCreated,
      lines_indexed: result.linesIndexed,
      bytes_indexed: result.bytesIndexed,
      updated_at: new Date().toISOString(),
    })
    .eq("id", repositoryId);
}

/**
 * Records a failure on both the job and the repository.
 *
 * The user-facing summary is deliberately generic; the specific reason goes to
 * the log. A raw provider or SQL error must never reach the browser.
 */
export async function failJob(
  jobId: string,
  repositoryId: string,
  error: { code: string; summary: string },
  retryable: boolean,
): Promise<void> {
  const db = getDb();

  await db
    .from("index_jobs")
    .update({
      status: retryable ? "queued" : "failed",
      step: retryable ? "retrying" : "failed",
      error_code: error.code,
      error_summary: error.summary,
      locked_at: null,
      finished_at: retryable ? null : new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);

  await markRepository(repositoryId, {
    status: retryable ? "queued" : "failed",
    status_message: error.summary,
    last_error_code: error.code,
  });
}

export async function markRepository(
  repositoryId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  await getDb()
    .from("repositories")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", repositoryId);
}
