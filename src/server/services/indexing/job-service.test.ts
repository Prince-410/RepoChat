// @vitest-environment node
/**
 * Index job lifecycle guarantees.
 *
 * A crashed worker leaves a job `running`, and the claim function only looks at
 * `queued`. Recovery must therefore exist and must run before a claim. Progress
 * writes double as the worker heartbeat; without that, a legitimate long index
 * would be declared stale and run twice.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const update = vi.fn();
let capturedPatch: Record<string, unknown> | undefined;

vi.mock("../../db/supabase", () => ({
  getDb: () => ({
    rpc,
    from: () => ({
      update: (patch: Record<string, unknown>) => {
        capturedPatch = patch;
        update(patch);
        return { eq: async () => ({ data: null, error: null }) };
      },
    }),
  }),
  requireOk: (value: unknown) => value,
}));

const { recoverStaleJobs, updateJobProgress } = await import("./job-service");

beforeEach(() => {
  rpc.mockReset();
  update.mockReset();
  capturedPatch = undefined;
});

describe("recoverStaleJobs", () => {
  it("asks the database to requeue jobs whose heartbeat stopped", async () => {
    rpc.mockResolvedValue({ data: 2, error: null });

    await expect(recoverStaleJobs(120)).resolves.toBe(2);
    expect(rpc).toHaveBeenCalledWith("fn_fail_stale_jobs", { p_stale_seconds: 120 });
  });

  it("returns zero rather than failing a tick when recovery is unavailable", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "function missing" } });

    await expect(recoverStaleJobs()).resolves.toBe(0);
  });
});

describe("updateJobProgress", () => {
  it("renews the lock on every progress write", async () => {
    const before = Date.now();
    await updateJobProgress("job-1", { step: "fetching", progressPercent: 42 });
    const after = Date.now();

    const lockedAt = capturedPatch?.["locked_at"];
    expect(typeof lockedAt).toBe("string");
    const timestamp = Date.parse(lockedAt as string);
    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(after);
    expect(capturedPatch?.["progress_percent"]).toBe(42);
  });

  it("clamps progress into the documented range", async () => {
    await updateJobProgress("job-1", { step: "writing", progressPercent: 140 });
    expect(capturedPatch?.["progress_percent"]).toBe(100);

    await updateJobProgress("job-1", { step: "writing", progressPercent: -10 });
    expect(capturedPatch?.["progress_percent"]).toBe(0);
  });
});
