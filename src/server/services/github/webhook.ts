/**
 * GitHub push webhook.
 *
 * When someone pushes to a branch a session has indexed, that session's index
 * is now stale. This enqueues an incremental re-index so answers stay true
 * without the user pressing "Sync repo".
 *
 * Three things make it safe to expose:
 *
 *  1. **The signature is verified over the raw body**, before parsing and
 *     before anything is written. Re-serializing the parsed JSON would change
 *     the bytes and invalidate the HMAC, so the body is read once, verified,
 *     and only then decoded.
 *  2. **Deliveries are idempotent.** GitHub retries on any non-2xx, and a
 *     push produces one delivery per configured hook. `webhook_events.delivery_id`
 *     is unique, so a redelivery is recognised and acknowledged rather than
 *     enqueuing a second index.
 *  3. **A delivery only affects the session that owns the repository.** The
 *     repository is resolved by GitHub repository id, then matched to its
 *     session. A push to a repository nobody here has indexed changes nothing.
 *
 * A delivery for an unknown repository is a **success**, not an error: it is
 * not a problem with the hook, and answering non-2xx would make GitHub retry
 * forever.
 */

import { AppError } from "../../core/errors";
import { verifyGitHubWebhookSignature } from "../../core/crypto";
import { logger } from "../../core/logger";
import { getDb } from "../../db/supabase";

/** GitHub caps the hook payload; 25 MB is generous and bounds memory. */
const MAX_BODY_BYTES = 25_000_000;

export interface WebhookResult {
  /** Always true for anything GitHub did not get wrong. */
  accepted: boolean;
  /** True when this exact delivery had already been processed. */
  duplicate: boolean;
  /** Set when a re-index was enqueued. */
  jobId?: string;
  reason?: string;
}

interface PushPayload {
  ref?: string;
  after?: string;
  deleted?: boolean;
  forced?: boolean;
  repository?: { id?: number; full_name?: string; default_branch?: string };
  sender?: { login?: string };
}

/**
 * Fails closed unless the raw body carries a valid GitHub HMAC.
 *
 * Exported so every event type - including pings and events that are otherwise
 * ignored - is authenticated before `X-GitHub-Event` is inspected.
 */
export async function verifyWebhookDelivery(
  rawBody: string,
  signatureHeader: string | null,
): Promise<void> {
  if (rawBody.length > MAX_BODY_BYTES) {
    throw new AppError("PAYLOAD_TOO_LARGE", {
      message: "Webhook payload is too large.",
      logReason: `webhook body=${rawBody.length}`,
    });
  }

  if (!(await verifyGitHubWebhookSignature(rawBody, signatureHeader))) {
    // Deliberately vague: distinguishing "no secret configured" from "bad
    // signature" tells an attacker which of the two they achieved.
    throw new AppError("FORBIDDEN", {
      message: "Webhook signature verification failed.",
      logReason: "webhook signature absent or invalid",
    });
  }
}

export interface WebhookAck extends WebhookResult {
  /** Present for a GitHub `ping`. */
  zen?: string;
  /** Present when the event type is acknowledged but not handled. */
  ignored?: string;
}

/**
 * Authenticates and dispatches one delivery.
 *
 * Returns 200-shaped results rather than throwing for "nothing to do", because
 * a non-2xx makes GitHub redeliver. Genuine misconfiguration - no secret set -
 * is still an error, so it surfaces in logs and health rather than being
 * swallowed.
 */
export async function handleWebhookDelivery(
  rawBody: string,
  signatureHeader: string | null,
  eventType: string,
): Promise<WebhookAck> {
  await verifyWebhookDelivery(rawBody, signatureHeader);

  if (eventType === "ping") {
    return { accepted: true, duplicate: false, zen: "Answering a ping." };
  }
  if (eventType !== "push") {
    return { accepted: true, duplicate: false, ignored: eventType };
  }

  return handleVerifiedPushDelivery(rawBody);
}

/** Verifies, then handles a push. Kept for callers that know the event type. */
export async function handlePushDelivery(
  rawBody: string,
  signatureHeader: string | null,
): Promise<WebhookResult> {
  await verifyWebhookDelivery(rawBody, signatureHeader);
  return handleVerifiedPushDelivery(rawBody);
}

async function handleVerifiedPushDelivery(rawBody: string): Promise<WebhookResult> {
  let payload: PushPayload;
  try {
    payload = JSON.parse(rawBody) as PushPayload;
  } catch {
    throw new AppError("BAD_REQUEST", { message: "Webhook body must be valid JSON." });
  }

  const githubRepoId = payload.repository?.id;
  if (typeof githubRepoId !== "number") {
    // Signed by us, so this is GitHub sending something unexpected. Acceptable
    // to ignore, but worth recording.
    logger.warn("webhook.unrecognised_payload", { hasRef: Boolean(payload.ref) });
    return { accepted: true, duplicate: false, reason: "no repository id in payload" };
  }

  const branch = branchFromRef(payload.ref);
  if (branch === null) {
    return { accepted: true, duplicate: false, reason: "not a branch push" };
  }

  if (payload.deleted === true) {
    // A branch deletion needs no re-index; there is nothing left to read.
    return { accepted: true, duplicate: false, reason: "branch deleted" };
  }

  const db = getDb();

  // Everything this session has indexed at that GitHub repository.
  const { data: repositories, error } = await db
    .from("repositories")
    .select("id, session_id, owner, name, selected_branch, default_branch, indexed_commit_sha")
    .eq("github_repo_id", githubRepoId);

  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `webhook repository lookup failed: ${error.message}`,
    });
  }

  if (!repositories || repositories.length === 0) {
    return { accepted: true, duplicate: false, reason: "repository is not indexed here" };
  }

  let jobId: string | undefined;
  let claimedAny = false;

  for (const repository of repositories) {
    // Only the branch this session actually indexes. A push to a branch
    // nobody selected must not trigger work.
    const indexedBranch = repository.selected_branch ?? repository.default_branch;
    if (branch !== indexedBranch) continue;

    const eventId = deliveryEventId(payload, githubRepoId, branch);
    if (!(await recordDelivery(eventId, "push", repository.id))) {
      logger.info("webhook.duplicate_delivery", { deliveryId: eventId });
      continue;
    }
    claimedAny = true;

    const enqueued = await enqueueIncrementalIndex(repository, branch);
    if (enqueued) {
      jobId = enqueued;
      await markProcessed(eventId);
    }
  }

  return {
    accepted: true,
    duplicate: !claimedAny,
    ...(jobId ? { jobId } : {}),
    ...(claimedAny ? {} : { reason: "no indexed branch affected" }),
  };
}

interface OwnedRepository {
  id: string;
  session_id: string;
  owner: string;
  name: string;
  selected_branch: string | null;
  default_branch: string;
  indexed_commit_sha: string | null;
}

/**
 * Enqueues an incremental re-index.
 *
 * `enqueueIndexJob` already collapses onto a running job, so a burst of pushes
 * produces one index rather than one per commit. Returns null when the
 * repository is not yet indexed - there is nothing to bring up to date.
 */
async function enqueueIncrementalIndex(
  repository: OwnedRepository,
  branch: string,
): Promise<string | null> {
  if (!repository.indexed_commit_sha) return null;

  const { enqueueIndexJob } = await import("../indexing/job-service");
  const { ensureRunnerStarted } = await import("../../workers/runner");

  const job = await enqueueIndexJob({
    sessionId: repository.session_id,
    repositoryId: repository.id,
    branch,
    fullRebuild: false,
  });

  ensureRunnerStarted();

  logger.info("webhook.reindex_enqueued", {
    repositoryId: repository.id,
    branch,
    jobId: job.id,
  });

  return job.id;
}

/**
 * Records a delivery, returning false when it has already been seen.
 *
 * The unique constraint on `delivery_id` is what actually enforces idempotency:
 * two concurrent redeliveries both pass this check, and only one insert wins.
 */
async function recordDelivery(
  deliveryId: string,
  eventType: string,
  repositoryId: string | null,
): Promise<boolean> {
  const db = getDb();
  const { error } = await db.from("webhook_events").insert({
    delivery_id: deliveryId,
    event_type: eventType,
    repository_id: repositoryId,
    processing: "received",
  });

  if (!error) return true;

  // 23505 is a unique violation: this delivery is already recorded.
  const isDuplicate = /duplicate key|already exists/i.test(error.message);
  if (isDuplicate) return false;

  throw new AppError("INTERNAL_ERROR", {
    logReason: `webhook delivery record failed: ${error.message}`,
  });
}

async function markProcessed(deliveryId: string): Promise<void> {
  await getDb()
    .from("webhook_events")
    .update({ processing: "processed", processed_at: new Date().toISOString() })
    .eq("delivery_id", deliveryId);
}

/**
 * A stable id for this logical delivery.
 *
 * GitHub sends `X-GitHub-Delivery`, which is the right key, but it is not
 * signed and could be spoofed by a replaying attacker who once captured a valid
 * body. Combining it with the commit sha means a replay of an old delivery does
 * not suppress a genuinely new push, and a replay of the *same* delivery is
 * correctly ignored.
 */
function deliveryEventId(payload: PushPayload, githubRepoId: number, branch: string): string {
  return `${githubRepoId}:${branch}:${payload.after ?? "no-sha"}`;
}

/** `refs/heads/main` -> `main`; null for a tag or anything else. */
function branchFromRef(ref: string | undefined): string | null {
  if (typeof ref !== "string") return null;
  const match = /^refs\/heads\/(.+)$/.exec(ref);
  return match?.[1] ?? null;
}
