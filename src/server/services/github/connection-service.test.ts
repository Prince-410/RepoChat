// @vitest-environment node
/**
 * Multi-account connection rules.
 *
 * A session can hold several accounts but uses one at a time. The tests below
 * pin the parts the UI depends on: switching changes which token is served,
 * removing the active account falls back to another one (or anonymous), and an
 * operation without a usable credential fails closed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetEnvCache, setRuntimeEnv } from "../../config/env";

const KEY = Buffer.alloc(32, 7).toString("base64");

interface MockConnectionRow {
  id: string;
  session_id: string;
  github_user_id: number;
  github_login: string;
  scopes: string[];
  token_ciphertext?: string;
  token_iv?: string;
}

let connectionRows: MockConnectionRow[] = [];
let activeBySession: Record<string, string | null> = {};
let nextId = 1;

type Filters = Record<string, unknown>;

function newRow(params: Record<string, unknown>): MockConnectionRow {
  return {
    id: `conn-${nextId++}`,
    session_id: params["p_session_id"] as string,
    github_user_id: params["p_user_id"] as number,
    github_login: params["p_login"] as string,
    scopes: params["p_scopes"] as string[],
    token_ciphertext: params["p_token_ciphertext"] as string,
    token_iv: params["p_token_iv"] as string,
  };
}

function matching(filters: Filters): MockConnectionRow[] {
  let rows = [...connectionRows];
  if (typeof filters["session_id"] === "string") {
    rows = rows.filter((row) => row.session_id === filters["session_id"]);
  }
  if (typeof filters["id"] === "string") {
    rows = rows.filter((row) => row.id === filters["id"]);
  }
  return rows;
}

vi.mock("../../db/supabase", () => ({
  getDb: () => ({
    from: (table: string) => {
      const filters: Filters = {};
      const builder = {
        select: () => builder,
        update: () => builder,
        delete: () => builder,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return builder;
        },
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => {
          if (table === "app_sessions") {
            return {
              data: { active_connection_id: activeBySession[filters["id"] as string] ?? null },
              error: null,
            };
          }
          const rows = matching(filters);
          // `newestConnectionId` relies on the newest row being first.
          return { data: rows.at(-1) ?? null, error: null };
        },
        single: async () => {
          const rows = matching(filters);
          return { data: rows.at(-1) ?? null, error: null };
        },
        then: (resolve: (value: unknown) => unknown) => {
          const rows = matching(filters).reverse();
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return builder;
    },
    rpc: vi.fn(async (fn: string, params: Record<string, unknown>) => {
      const sessionId = params["p_session_id"] as string;

      if (fn === "fn_register_github_connection") {
        const userId = params["p_user_id"] as number;
        let row = connectionRows.find(
          (candidate) => candidate.session_id === sessionId && candidate.github_user_id === userId,
        );
        if (row) {
          Object.assign(row, {
            github_login: params["p_login"],
            scopes: params["p_scopes"],
            token_ciphertext: params["p_token_ciphertext"],
            token_iv: params["p_token_iv"],
          });
        } else {
          row = newRow(params);
          connectionRows.push(row);
        }
        activeBySession[sessionId] = row.id;
        return {
          data: [{ id: row.id, github_login: row.github_login, scopes: row.scopes }],
          error: null,
        };
      }

      if (fn === "fn_activate_github_connection") {
        const row = matching({
          session_id: sessionId,
          id: params["p_connection_id"],
        })[0];
        if (!row) return { data: null, error: { message: "connection not found" } };
        if (!row.token_ciphertext || !row.token_iv) {
          return { data: null, error: { message: "connection has no credential" } };
        }
        activeBySession[sessionId] = row.id;
        return {
          data: [{ id: row.id, github_login: row.github_login, scopes: row.scopes }],
          error: null,
        };
      }

      if (fn === "fn_remove_github_connection") {
        const row = matching({
          session_id: sessionId,
          id: params["p_connection_id"],
        })[0];
        if (!row) return { data: null, error: { message: "connection not found" } };
        connectionRows = connectionRows.filter((candidate) => candidate.id !== row.id);
        const wasActive = activeBySession[sessionId] === row.id;
        const next = connectionRows
          .filter((candidate) => candidate.session_id === sessionId)
          .at(-1);
        if (wasActive) activeBySession[sessionId] = next?.id ?? null;
        return {
          data: [
            {
              removed_repositories: 0,
              removed_chats: 0,
              next_connection_id: wasActive ? (next?.id ?? null) : activeBySession[sessionId],
            },
          ],
          error: null,
        };
      }

      throw new Error(`unexpected rpc ${fn}`);
    }),
  }),
}));

const {
  activateConnection,
  disconnect,
  getAccessToken,
  getActiveConnectionId,
  listConnections,
  removeConnection,
  requireAccessToken,
  requireRepositoryToken,
  upsertConnection,
} = await import("./connection-service");

beforeEach(() => {
  setRuntimeEnv({});
  process.env["TOKEN_ENCRYPTION_KEY"] = KEY;
  resetEnvCache();
  connectionRows = [];
  activeBySession = {};
  nextId = 1;
});

afterEach(() => {
  delete process.env["TOKEN_ENCRYPTION_KEY"];
  resetEnvCache();
  setRuntimeEnv({});
});

async function connectTwoAccounts(): Promise<{ first: string; second: string }> {
  const first = await upsertConnection("sess-1", { id: 42, login: "octocat" }, "gho_first_token", [
    "repo",
  ]);
  const second = await upsertConnection("sess-1", { id: 43, login: "hubot" }, "gho_second_token", [
    "repo",
  ]);
  return { first: first.id, second: second.id };
}

describe("connection service", () => {
  it("upserts an account and stores its token encrypted", async () => {
    const conn = await upsertConnection(
      "sess-1",
      { id: 42, login: "octocat" },
      "gho_test_token_secret",
      ["repo"],
    );

    expect(conn.login).toBe("octocat");
    expect(conn.hasToken).toBe(true);
    expect(conn.isActive).toBe(true);

    const decrypted = await getAccessToken("sess-1");
    expect(decrypted).toBe("gho_test_token_secret");
  });

  it("keeps both accounts and serves the active one's token", async () => {
    const { first, second } = await connectTwoAccounts();

    expect(await listConnections("sess-1")).toEqual([
      expect.objectContaining({ id: second, login: "hubot", isActive: true }),
      expect.objectContaining({ id: first, login: "octocat", isActive: false }),
    ]);

    await activateConnection("sess-1", first);
    expect(await getAccessToken("sess-1")).toBe("gho_first_token");
    expect(await getActiveConnectionId("sess-1")).toBe(first);
  });

  it("serves a repository's own account even when another is active", async () => {
    const { first, second } = await connectTwoAccounts();
    await activateConnection("sess-1", second);

    await expect(
      requireRepositoryToken({ session_id: "sess-1", connection_id: first }),
    ).resolves.toBe("gho_first_token");
  });

  it("refuses to activate an account that belongs to another session", async () => {
    await connectTwoAccounts();

    await expect(activateConnection("sess-2", "conn-1")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("fails closed with GITHUB_PERMISSION_DENIED when no token exists", async () => {
    await expect(requireAccessToken("nonexistent-session")).rejects.toMatchObject({
      code: "GITHUB_PERMISSION_DENIED",
      message: "Connect GitHub to continue.",
    });
  });

  it("removing the active account falls back to the remaining one", async () => {
    const { first, second } = await connectTwoAccounts();
    await activateConnection("sess-1", second);

    const removal = await removeConnection("sess-1", second);
    expect(removal.nextConnectionId).toBe(first);
    expect(await getActiveConnectionId("sess-1")).toBe(first);
    expect(await getAccessToken("sess-1")).toBe("gho_first_token");
  });

  it("removing the last account disconnects the session", async () => {
    await upsertConnection("sess-1", { id: 42, login: "octocat" }, "gho_only_token", ["repo"]);

    const removal = await disconnect("sess-1");
    expect(removal?.nextConnectionId).toBeNull();
    expect(await getActiveConnectionId("sess-1")).toBeUndefined();
    expect(await getAccessToken("sess-1")).toBeUndefined();
  });
});
