/**
 * Background indexing worker.
 *
 * Indexing never runs inside a chat request. This loop claims queued jobs from
 * Postgres and processes them out of band.
 *
 * Two deployment shapes, because the default platform is request-driven:
 *
 *  - Development / long-lived Node: the loop starts lazily on first use and
 *    keeps running in-process.
 *  - Cloudflare Workers and other request-driven platforms: in-process state is
 *    not guaranteed to survive between requests, so set
 *    `INDEX_WORKER_ENABLED=false` and call the tick endpoint from a cron
 *    trigger. `tickOnce` is exactly what that endpoint calls.
 *
 * Concurrency is bounded so a burst of jobs cannot saturate the GitHub or
 * embedding rate limits.
 */

import { getServerEnv } from "../config/env";
import { AppError, isAppError } from "../core/errors";
import { logger } from "../core/logger";
import { GitHubClient } from "../services/github/client";
import { Embedder, readEmbedderConfig } from "../ingestion/embedder";
import { indexRepository } from "../ingestion/indexer";
import { requireRepositoryToken } from "../services/github/connection-service";
import { loadRowAnyAccount } from "../services/github/repository-service";
import {
  claimJobs,
  completeJob,
  failJob,
  markRepository,
  recoverStaleJobs,
  updateJobProgress,
  type IndexJobRow,
} from "../services/indexing/job-service";

let running = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Maximum automatic attempts before a job is parked as failed. */
const MAX_ATTEMPTS = 3;

export interface TickResult {
  claimed: number;
  succeeded: number;
  failed: number;
}

/**
 * Claims and processes whatever is queued, up to the concurrency limit.
 * Safe to call repeatedly and from multiple processes.
 */
export async function tickOnce(): Promise<TickResult> {
  const env = getServerEnv();
  const concurrency = Math.max(1, env.INDEX_WORKER_CONCURRENCY);

  // A worker that crashed mid-job left its row `running`; claiming only sees
  // `queued`, so recovery must happen before the claim or the job is stranded.
  const recovered = await recoverStaleJobs();
  if (recovered > 0) logger.info("index_worker.stale_jobs_requeued", { recovered });

  const jobs = await claimJobs(concurrency);
  if (jobs.length === 0) return { claimed: 0, succeeded: 0, failed: 0 };

  logger.info("index_worker.tick", { claimed: jobs.length });

  let succeeded = 0;
  let failed = 0;

  await Promise.all(
    jobs.map(async (job) => {
      try {
        await processJob(job);
        succeeded += 1;
      } catch (error) {
        failed += 1;
        const appError = isAppError(error) ? error : new AppError("INTERNAL_ERROR");
        const retryable = isRetryable(appError, job);
        logger.error("index_worker.job_failed", {
          jobId: job.id,
          repositoryId: job.repository_id,
          code: appError.code,
          logReason: appError.logReason ?? "unknown",
        });
        await failJob(
          job.id,
          job.repository_id,
          { code: appError.code, summary: friendlySummary(appError) },
          retryable,
        );
      }
    }),
  );

  return { claimed: jobs.length, succeeded, failed };
}

async function processJob(job: IndexJobRow): Promise<void> {
  const startedAt = Date.now();
  // The worker is privileged, but never trusts identifiers blindly: the
  // repository is resolved through its *persisted* session ownership, and the
  // authorization to reach GitHub is re-checked before any fetch begins. The
  // credential belongs to the repository's own account, not the active one, so
  // switching accounts never changes which identity indexes what. A connection
  // deleted (or GitHub permission lost) between enqueue and claim fails the job
  // here instead of half-indexing with someone else's budget - there is none to
  // fall back to by design.
  const repository = await loadRowAnyAccount(job.session_id, job.repository_id);
  // Authorization re-check. The indexer resolves the same credential itself;
  // an explicit check here means a job whose credential vanished after enqueue
  // fails before any repository row is touched.
  await requireRepositoryToken(repository);

  await markRepository(job.repository_id, {
    status: "indexing",
    status_message: "Indexing in progress.",
    last_error_code: null,
  });

  const github = new GitHubClient({ timeoutMs: 20_000 });

  // Progress is written at most a few times a second rather than on every
  // file; the database is not a progress-bar.
  let lastWrite = 0;
  const outcome = await indexRepository(
    {
      repositoryId: job.repository_id,
      sessionId: job.session_id,
      connectionId: repository.connection_id,
      owner: repository.owner,
      repo: repository.name,
      branch: job.branch,
      fullRebuild: job.full_rebuild,
      visibility: repository.visibility,
    },
    {
      github,
      embedder: new Embedder(readEmbedderConfig()),
      onProgress: async (progress) => {
        const now = Date.now();
        if (now - lastWrite < 750 && progress.progressPercent < 100) return;
        lastWrite = now;
        await updateJobProgress(job.id, {
          step: progress.step,
          progressPercent: progress.progressPercent,
          filesDiscovered: progress.filesDiscovered,
          filesProcessed: progress.filesProcessed,
          filesSkipped: progress.filesSkipped,
          filesFailed: progress.filesFailed,
          chunksCreated: progress.chunksCreated,
        });
      },
    },
  );

  await completeJob(job.id, job.repository_id, {
    commitSha: outcome.commitSha,
    filesIndexed: outcome.filesProcessed,
    chunksCreated: outcome.chunksCreated,
    linesIndexed: outcome.linesIndexed,
    bytesIndexed: outcome.bytesIndexed,
  });

  logger.info("index_worker.job_succeeded", {
    jobId: job.id,
    repositoryId: job.repository_id,
    filesProcessed: outcome.filesProcessed,
    filesReused: outcome.filesReused,
    filesRemoved: outcome.filesRemoved,
    chunksCreated: outcome.chunksCreated,
    latencyMs: Date.now() - startedAt,
  });
}

function isRetryable(error: AppError, job: IndexJobRow): boolean {
  if (job.attempt >= MAX_ATTEMPTS) return false;
  return (
    error.code === "GITHUB_RATE_LIMITED" ||
    error.code === "PROVIDER_ERROR" ||
    error.code === "PROVIDER_TIMEOUT" ||
    error.code === "PROVIDER_UNAVAILABLE" ||
    error.code === "INTERNAL_ERROR"
  );
}

/** A message safe to show a user, without provider or SQL internals. */
function friendlySummary(error: AppError): string {
  switch (error.code) {
    case "GITHUB_RATE_LIMITED":
      return "GitHub rate limit reached. Try again later, then sync again.";
    case "GITHUB_AUTH_FAILED":
      return "The stored GitHub credential was revoked or expired. Reconnect GitHub, then sync again.";
    case "GITHUB_PERMISSION_DENIED":
      return "GitHub denied access to this repository. Check that your GitHub account can read it, then sync again.";
    case "GITHUB_REPO_NOT_FOUND":
      return "The repository or branch could not be found on GitHub.";
    case "VALIDATION_FAILED":
      return error.message;
    case "CONFIG_INVALID":
      return "The server is missing configuration needed for indexing.";
    default:
      return "Indexing failed. Check the server logs for details.";
  }
}

/**
 * Starts the in-process loop. Safe to call many times; only the first call
 * schedules work.
 */
export function ensureRunnerStarted(): void {
  if (running) return;

  let env;
  try {
    env = getServerEnv();
  } catch {
    return;
  }
  if (!env.INDEX_WORKER_ENABLED) return;

  running = true;
  logger.info("index_worker.started", { intervalMs: env.INDEX_WORKER_INTERVAL_MS });

  const loop = async () => {
    if (!running) return;
    try {
      await tickOnce();
    } catch (error) {
      logger.error("index_worker.tick_failed", {
        logReason: error instanceof Error ? error.message : "unknown",
      });
    }
    if (running) timer = setTimeout(loop, env.INDEX_WORKER_INTERVAL_MS);
  };

  timer = setTimeout(loop, env.INDEX_WORKER_INTERVAL_MS);
}

export function stopRunner(): void {
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
}

export function isRunnerActive(): boolean {
  return running;
}
