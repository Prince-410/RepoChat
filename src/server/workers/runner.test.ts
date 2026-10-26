// @vitest-environment node
/**
 * Worker tick ordering.
 *
 * `fn_claim_index_jobs` only claims `queued` rows. A worker that died mid-job
 * leaves a `running` row that recovery must requeue *before* the claim runs;
 * otherwise the job is stranded and no amount of ticking will pick it up.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const recoverStaleJobs = vi.fn();
const claimJobs = vi.fn();

vi.mock("../config/env", () => ({
  getServerEnv: () => ({ INDEX_WORKER_CONCURRENCY: 2 }),
}));

vi.mock("../services/indexing/job-service", () => ({
  recoverStaleJobs,
  claimJobs,
  completeJob: vi.fn(),
  failJob: vi.fn(),
  markRepository: vi.fn(),
  updateJobProgress: vi.fn(),
}));

vi.mock("../services/github/repository-service", () => ({
  loadRow: vi.fn(),
  loadRowAnyAccount: vi.fn(),
}));
vi.mock("../services/github/connection-service", () => ({
  requireRepositoryToken: vi.fn(),
}));
vi.mock("../ingestion/indexer", () => ({ indexRepository: vi.fn() }));
vi.mock("../ingestion/embedder", () => ({
  Embedder: class {},
  readEmbedderConfig: () => ({}),
}));
vi.mock("../services/github/client", () => ({ GitHubClient: class {} }));

const { tickOnce } = await import("./runner");

beforeEach(() => {
  recoverStaleJobs.mockReset();
  claimJobs.mockReset();
  recoverStaleJobs.mockResolvedValue(1);
  claimJobs.mockResolvedValue([]);
});

describe("tickOnce", () => {
  it("recovers stale jobs before claiming new ones", async () => {
    await tickOnce();

    expect(recoverStaleJobs).toHaveBeenCalledTimes(1);
    expect(claimJobs).toHaveBeenCalledTimes(1);
    expect(recoverStaleJobs.mock.invocationCallOrder[0]).toBeLessThan(
      claimJobs.mock.invocationCallOrder[0] as number,
    );
  });

  it("still claims when nothing needed recovery", async () => {
    recoverStaleJobs.mockResolvedValue(0);
    await expect(tickOnce()).resolves.toEqual({ claimed: 0, succeeded: 0, failed: 0 });
    expect(claimJobs).toHaveBeenCalledWith(2);
  });
});
