// @vitest-environment node
/**
 * Webhook handling.
 *
 * The threat model is specific: an attacker who can reach this endpoint but
 * does not know the secret. So the tests are about what happens *without* a
 * valid signature, and about not doing work twice, rather than about the happy
 * path.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hmacSha256 } from "../../core/crypto";
import { setRuntimeEnv } from "../../config/env";

const SECRET = "a-webhook-secret-of-sufficient-length";

/** Repository rows the fake database will "contain". */
let repositories: Array<Record<string, unknown>> = [];
/** delivery_ids already recorded, standing in for the unique constraint. */
let recorded = new Set<string>();
/** Jobs the indexer was asked to enqueue. */
let enqueued: Array<{ repositoryId: string; branch: string }> = [];

vi.mock("../../db/supabase", () => ({
  getDb: () => ({
    from(table: string) {
      return {
        select: () => ({
          eq: (_column: string, value: unknown) => ({
            then: async (resolve: (r: { data: unknown; error: unknown }) => unknown) => {
              if (table === "repositories") {
                resolve({
                  data: repositories.filter((r) => r["github_repo_id"] === value),
                  error: null,
                });
              } else {
                resolve({ data: null, error: null });
              }
            },
          }),
        }),
        insert(values: Record<string, unknown>) {
          // `await db.from(t).insert(v)` is valid PostgREST usage and executes
          // on await, so the mock must be thenable rather than requiring an
          // explicit `.select()`.
          return {
            select: () => ({ single: async () => insertResult(table, values) }),
            then: (resolve: (r: { data: unknown; error: unknown }) => unknown) =>
              Promise.resolve(insertResult(table, values)).then(resolve),
          };
        },
        update: () => ({
          eq: () => Promise.resolve({ data: null, error: null }),
        }),
      };
    },
  }),
  requireOk: (value: unknown) => value,
}));

vi.mock("../indexing/job-service", () => ({
  enqueueIndexJob: async (input: { repositoryId: string; branch: string }) => {
    enqueued.push({ repositoryId: input.repositoryId, branch: input.branch });
    return { id: `job-${enqueued.length}` };
  },
}));

vi.mock("../../workers/runner", () => ({ ensureRunnerStarted: () => undefined }));

/** Models the unique constraint on `webhook_events.delivery_id`. */
function insertResult(table: string, values: Record<string, unknown>) {
  if (table !== "webhook_events") return { data: null, error: null };
  const id = values["delivery_id"] as string;
  if (recorded.has(id)) {
    return { data: null, error: { message: "duplicate key value violates unique constraint" } };
  }
  recorded.add(id);
  return { data: { id: 1 }, error: null };
}

const { handlePushDelivery, handleWebhookDelivery, verifyWebhookDelivery } =
  await import("./webhook");

async function sign(body: string, secret = SECRET): Promise<string> {
  return `sha256=${await hmacSha256(secret, body)}`;
}

function push(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    ref: "refs/heads/main",
    after: "abc123",
    repository: { id: 111, full_name: "acme/widget", default_branch: "main" },
    sender: { login: "someone" },
    ...overrides,
  });
}

const indexed = (overrides: Record<string, unknown> = {}) => ({
  id: "repo-1",
  session_id: "session-1",
  github_repo_id: 111,
  owner: "acme",
  name: "widget",
  selected_branch: "main",
  default_branch: "main",
  indexed_commit_sha: "oldcommit",
  ...overrides,
});

beforeEach(() => {
  repositories = [];
  recorded = new Set();
  enqueued = [];
  setRuntimeEnv({ GITHUB_WEBHOOK_SECRET: SECRET });
});

afterEach(() => {
  setRuntimeEnv({ GITHUB_WEBHOOK_SECRET: "" });
});

describe("signature verification", () => {
  it("rejects a delivery with no signature", async () => {
    await expect(handlePushDelivery(push(), null)).rejects.toMatchObject({ status: 403 });
    expect(enqueued).toEqual([]);
  });

  it("rejects a valid body signed with the wrong secret", async () => {
    const body = push();
    await expect(
      handlePushDelivery(body, await sign(body, "the-wrong-secret")),
    ).rejects.toMatchObject({ status: 403 });
    expect(enqueued).toEqual([]);
  });

  it("rejects a tampered body under a valid signature", async () => {
    const signature = await sign(push());
    // The attacker keeps the signature and swaps the payload - the classic
    // reason the HMAC must be over the exact bytes received.
    const tampered = push({ repository: { id: 999, full_name: "evil/repo" } });
    await expect(handlePushDelivery(tampered, signature)).rejects.toMatchObject({ status: 403 });
  });

  it("rejects a truncated signature", async () => {
    const body = push();
    const signature = await sign(body);
    await expect(handlePushDelivery(body, signature.slice(0, -2))).rejects.toMatchObject({
      status: 403,
    });
  });

  it("accepts a correctly signed delivery", async () => {
    repositories = [indexed()];
    const body = push();
    const result = await handlePushDelivery(body, await sign(body));
    expect(result.accepted).toBe(true);
    expect(result.jobId).toBe("job-1");
  });

  it("fails closed when no secret is configured", async () => {
    // Configured with nothing, so any signature must be refused rather than
    // falling through to an unsigned path.
    setRuntimeEnv({ GITHUB_WEBHOOK_SECRET: "" });
    const body = push();
    await expect(
      handlePushDelivery(body, `sha256=${await hmacSha256(SECRET, body)}`),
    ).rejects.toMatchObject({ status: 403 });
    expect(enqueued).toEqual([]);
  });
});

describe("event authentication", () => {
  const ping = JSON.stringify({ zen: "Non-blocking is better than blocking.", hook_id: 1 });

  it("rejects an unsigned ping before acknowledging it", async () => {
    // A ping used to be answered before the signature was checked, which let
    // anyone confirm the endpoint was live and, worse, meant the HMAC rule was
    // not applied uniformly across event types.
    await expect(handleWebhookDelivery(ping, null, "ping")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("accepts a correctly signed ping", async () => {
    const result = await handleWebhookDelivery(
      ping,
      `sha256=${await hmacSha256(SECRET, ping)}`,
      "ping",
    );
    expect(result).toMatchObject({ accepted: true, duplicate: false });
    expect(result.zen).toBeTruthy();
  });

  it("rejects an unsigned event type that is otherwise ignored", async () => {
    await expect(
      handleWebhookDelivery(JSON.stringify({ action: "opened" }), null, "issues"),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("acknowledges a signed event it does not handle", async () => {
    const body = JSON.stringify({ action: "opened" });
    const result = await handleWebhookDelivery(
      body,
      `sha256=${await hmacSha256(SECRET, body)}`,
      "issues",
    );
    expect(result).toMatchObject({ accepted: true, ignored: "issues" });
    expect(enqueued).toEqual([]);
  });

  it("exposes the same verification for every caller", async () => {
    const body = push();
    await expect(verifyWebhookDelivery(body, null)).rejects.toMatchObject({ status: 403 });
    await expect(
      verifyWebhookDelivery(body, `sha256=${await hmacSha256(SECRET, body)}`),
    ).resolves.toBeUndefined();
  });
});

describe("what a push triggers", () => {
  it("re-indexes the branch the session actually indexed", async () => {
    repositories = [indexed()];
    const body = push();
    await handlePushDelivery(body, await sign(body));
    expect(enqueued).toEqual([{ repositoryId: "repo-1", branch: "main" }]);
  });

  it("ignores a push to a branch nobody selected", async () => {
    repositories = [indexed({ selected_branch: "develop" })];
    const body = push({ ref: "refs/heads/main" });
    const result = await handlePushDelivery(body, await sign(body));
    expect(enqueued).toEqual([]);
    expect(result.reason).toBe("no indexed branch affected");
  });

  it("ignores a tag push", async () => {
    repositories = [indexed()];
    const body = push({ ref: "refs/tags/v1.2.3" });
    const result = await handlePushDelivery(body, await sign(body));
    expect(enqueued).toEqual([]);
    expect(result.reason).toBe("not a branch push");
  });

  it("ignores a branch deletion", async () => {
    repositories = [indexed()];
    const body = push({ deleted: true });
    const result = await handlePushDelivery(body, await sign(body));
    expect(enqueued).toEqual([]);
    expect(result.reason).toBe("branch deleted");
  });

  it("acknowledges a repository nobody here has indexed", async () => {
    // A non-2xx would make GitHub retry forever, so "nothing to do" is a 200.
    const body = push();
    const result = await handlePushDelivery(body, await sign(body));
    expect(result.accepted).toBe(true);
    expect(result.reason).toBe("repository is not indexed here");
    expect(enqueued).toEqual([]);
  });

  it("does not re-index a repository that has never been indexed", async () => {
    repositories = [indexed({ indexed_commit_sha: null })];
    const body = push();
    await handlePushDelivery(body, await sign(body));
    expect(enqueued).toEqual([]);
  });

  it("rejects a signed body that is not JSON", async () => {
    const body = "not json at all";
    await expect(handlePushDelivery(body, await sign(body))).rejects.toMatchObject({ status: 400 });
  });
});

describe("idempotency", () => {
  it("processes a redelivery only once", async () => {
    repositories = [indexed()];
    const body = push();
    const signature = await sign(body);

    const first = await handlePushDelivery(body, signature);
    const second = await handlePushDelivery(body, signature);

    expect(first.jobId).toBe("job-1");
    expect(second.duplicate).toBe(true);
    expect(enqueued).toHaveLength(1);
  });

  it("treats a new commit on the same branch as a new delivery", async () => {
    repositories = [indexed()];
    const first = await handlePushDelivery(
      push({ after: "commit-1" }),
      await sign(push({ after: "commit-1" })),
    );
    const secondBody = push({ after: "commit-2" });
    const second = await handlePushDelivery(secondBody, await sign(secondBody));

    expect(first.jobId).toBeDefined();
    expect(second.jobId).toBeDefined();
    expect(enqueued).toHaveLength(2);
  });
});
