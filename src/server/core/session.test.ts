// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetEnvCache, setRuntimeEnv } from "../config/env";
import { AppError } from "./errors";
import { signSessionPayload } from "./crypto";

const KEY = Buffer.alloc(32, 5).toString("base64");
const SECRET = "session-secret-key-at-least-32-bytes-long";

interface MockSessionRow {
  id: string;
  is_anonymous: boolean;
  github_login: string | null;
  github_user_id: number | null;
  revoked_at: string | null;
  last_seen_at: string;
}

let mockSessionRows: Record<string, MockSessionRow> = {};

vi.mock("../db/supabase", () => ({
  getDb: () => ({
    from: (_table: string) => ({
      insert: (record: Partial<MockSessionRow>) => ({
        select: () => ({
          single: async () => {
            const id = "mock-session-id-" + Math.random().toString(36).slice(2);
            const row: MockSessionRow = {
              id,
              is_anonymous: record.is_anonymous ?? true,
              github_login: null,
              github_user_id: null,
              revoked_at: null,
              last_seen_at: new Date().toISOString(),
            };
            mockSessionRows[id] = row;
            return { data: row, error: null };
          },
        }),
      }),
      select: () => ({
        eq: (_field: string, value: string) => ({
          maybeSingle: async () => {
            return { data: mockSessionRows[value] ?? null, error: null };
          },
        }),
      }),
      update: (updates: Partial<MockSessionRow>) => ({
        eq: (_field: string, value: string) => ({
          then: <TResult1 = undefined>(
            resolve: (value: undefined) => TResult1 | PromiseLike<TResult1>,
          ) => {
            const row = mockSessionRows[value];
            if (row) {
              Object.assign(row, updates);
            }
            return Promise.resolve(resolve(undefined));
          },
          select: () => ({
            single: async () => {
              const row = mockSessionRows[value];
              if (row) {
                Object.assign(row, updates);
                return { data: row, error: null };
              }
              return { data: null, error: new Error("session not found") };
            },
          }),
        }),
      }),
    }),
  }),
  requireOk: <T>(res: { data: T; error: Error | null }, op?: string): T => {
    if (res.error) throw new Error(`${op ?? "op"} failed: ${res.error.message}`);
    return res.data;
  },
}));

const {
  ensureSession,
  createSession,
  isGitHubAuthenticated,
  requireGitHubSession,
  clearedSessionCookie,
  revokeSession,
  SESSION_COOKIE,
} = await import("./session");

beforeEach(() => {
  setRuntimeEnv({});
  process.env["TOKEN_ENCRYPTION_KEY"] = KEY;
  process.env["SESSION_SECRET"] = SECRET;
  resetEnvCache();
  mockSessionRows = {};
});

afterEach(() => {
  delete process.env["TOKEN_ENCRYPTION_KEY"];
  delete process.env["SESSION_SECRET"];
  resetEnvCache();
  setRuntimeEnv({});
});

describe("session verification and lifecycle", () => {
  it("mints a new anonymous session on first contact (no cookie)", async () => {
    const req = new Request("http://localhost/");
    const result = await ensureSession(req);

    expect(result.session.id).toBeTruthy();
    expect(result.session.isAnonymous).toBe(true);
    expect(result.session.githubLogin).toBeNull();
    expect(result.setCookie).toContain(SESSION_COOKIE);
  });

  it("resolves an existing valid session from a signed cookie", async () => {
    const fresh = await createSession(false);
    mockSessionRows[fresh.id] = {
      id: fresh.id,
      is_anonymous: false,
      github_login: "octocat",
      github_user_id: 12345,
      revoked_at: null,
      last_seen_at: new Date().toISOString(),
    };

    const cookieVal = await signSessionPayload({
      sid: fresh.id,
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const req = new Request("http://localhost/", {
      headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(cookieVal)}` },
    });

    const result = await ensureSession(req);
    expect(result.session.id).toBe(fresh.id);
    expect(result.session.isAnonymous).toBe(false);
    expect(result.session.githubLogin).toBe("octocat");
    expect(result.setCookie).toBeUndefined();
  });

  it("rejects a tampered session cookie with 401 UNAUTHORIZED", async () => {
    const req = new Request("http://localhost/", {
      headers: { cookie: `${SESSION_COOKIE}=forged.invalid.payload` },
    });

    await expect(ensureSession(req)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      logReason: expect.stringContaining("signature or format invalid"),
    });
  });

  it("rejects an expired session cookie with 401 UNAUTHORIZED", async () => {
    const fresh = await createSession(false);
    const expiredCookieVal = await signSessionPayload({
      sid: fresh.id,
      exp: Math.floor(Date.now() / 1000) - 100, // in the past
    });

    const req = new Request("http://localhost/", {
      headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(expiredCookieVal)}` },
    });

    await expect(ensureSession(req)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      logReason: expect.stringContaining("session cookie expired"),
    });
  });

  it("rejects a revoked session with 401 UNAUTHORIZED", async () => {
    const fresh = await createSession(false);
    mockSessionRows[fresh.id] = {
      id: fresh.id,
      is_anonymous: false,
      github_login: "octocat",
      github_user_id: 12345,
      revoked_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
    };

    const cookieVal = await signSessionPayload({
      sid: fresh.id,
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const req = new Request("http://localhost/", {
      headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(cookieVal)}` },
    });

    await expect(ensureSession(req)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      logReason: expect.stringContaining("session revoked"),
    });
  });

  it("rejects an unknown session id with 401 UNAUTHORIZED", async () => {
    const cookieVal = await signSessionPayload({
      sid: "non-existent-session-id",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const req = new Request("http://localhost/", {
      headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(cookieVal)}` },
    });

    await expect(ensureSession(req)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      logReason: expect.stringContaining("session id not found"),
    });
  });

  it("correctly identifies GitHub authentication state", () => {
    expect(isGitHubAuthenticated({ id: "1", isAnonymous: true, githubLogin: null })).toBe(false);
    expect(isGitHubAuthenticated({ id: "2", isAnonymous: false, githubLogin: null })).toBe(false);
    expect(isGitHubAuthenticated({ id: "3", isAnonymous: true, githubLogin: "user" })).toBe(false);
    expect(isGitHubAuthenticated({ id: "4", isAnonymous: false, githubLogin: "user" })).toBe(true);
  });

  it("enforces requireGitHubSession guard", () => {
    expect(() =>
      requireGitHubSession({ id: "1", isAnonymous: true, githubLogin: null }),
    ).toThrowError(AppError);

    expect(() =>
      requireGitHubSession({ id: "2", isAnonymous: false, githubLogin: "octocat" }),
    ).not.toThrow();
  });

  it("produces a cleared cookie header with Max-Age=0", () => {
    const cleared = clearedSessionCookie();
    expect(cleared).toContain("Max-Age=0");
    expect(cleared).toContain(`${SESSION_COOKIE}=`);
    expect(cleared).toContain("HttpOnly");
  });
});
