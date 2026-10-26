// @vitest-environment node
/**
 * Sync route body handling.
 *
 * An empty body means "incremental sync with defaults". A body that is present
 * but malformed, oversized or wrongly typed is the caller's mistake and must
 * not be coerced into a default sync.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const enqueueIndexJob = vi.hoisted(() => vi.fn());

vi.mock("@/server/core/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/core/session")>();
  return {
    ...actual,
    ensureSession: async () => ({
      session: { id: "session-1", isAnonymous: false, githubLogin: "octocat" },
      setCookie: undefined,
      cookies: [],
    }),
  };
});

vi.mock("@/server/db/supabase", () => ({
  getDb: () => {
    throw new Error("database disabled in the sync-route test");
  },
  requireOk: (value: unknown) => value,
}));

vi.mock("@/server/services/indexing/job-service", () => ({
  enqueueIndexJob,
  toJobResponse: (row: Record<string, unknown>) => row,
}));

vi.mock("@/server/workers/runner", () => ({ ensureRunnerStarted: () => undefined }));

const { Route } = await import("@/routes/api/v1/repositories/$repositoryId/sync");
const { CSRF_HEADER } = await import("@/server/core/http");

const POST = (
  Route as unknown as {
    options: { server: { handlers: { POST: (input: unknown) => Promise<Response> } } };
  }
).options.server.handlers.POST;

const REPOSITORY_ID = "11111111-1111-4111-8111-111111111111";

function request(body: string | undefined, headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost:8080/api/v1/repositories/${REPOSITORY_ID}/sync`, {
    method: "POST",
    headers: {
      "sec-fetch-site": "same-origin",
      [CSRF_HEADER]: "1",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body }),
  });
}

async function invoke(req: Request) {
  const response = await POST({
    request: req,
    params: { repositoryId: REPOSITORY_ID },
  });
  return { status: response.status, body: await response.text() };
}

beforeEach(() => {
  enqueueIndexJob.mockReset();
  enqueueIndexJob.mockResolvedValue({
    id: "job-1",
    repository_id: REPOSITORY_ID,
    branch: "main",
    status: "queued",
  });
});

describe("POST /repositories/{id}/sync", () => {
  it("rejects malformed JSON instead of accepting a default sync", async () => {
    const { status, body } = await invoke(request("{not json"));

    expect(status).toBe(400);
    expect(JSON.parse(body).error.code).toBe("BAD_REQUEST");
    expect(enqueueIndexJob).not.toHaveBeenCalled();
  });

  it("rejects a wrongly typed body instead of ignoring the field", async () => {
    const { status } = await invoke(request(JSON.stringify({ full_rebuild: "yes" })));
    expect(status).toBe(422);
    expect(enqueueIndexJob).not.toHaveBeenCalled();
  });

  it("treats an empty body as a valid incremental sync", async () => {
    const { status } = await invoke(request(undefined));

    expect(status).toBe(202);
    expect(enqueueIndexJob).toHaveBeenCalledWith(
      expect.objectContaining({ repositoryId: REPOSITORY_ID, fullRebuild: false }),
    );
  });

  it("passes an explicit full rebuild through", async () => {
    const { status } = await invoke(
      request(JSON.stringify({ full_rebuild: true, branch: "develop" })),
    );

    expect(status).toBe(202);
    expect(enqueueIndexJob).toHaveBeenCalledWith(
      expect.objectContaining({ branch: "develop", fullRebuild: true }),
    );
  });
});
