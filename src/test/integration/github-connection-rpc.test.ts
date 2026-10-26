// @vitest-environment node
/**
 * Regression: the OAuth callback registers a connection through
 * `fn_register_github_connection`. A PL/pgSQL table function whose OUT
 * parameter is named `id` makes an unqualified `where id = ...` ambiguous, and
 * that failure is invisible to the unit tests because they stub the RPC.
 *
 * Also covers the multi-account contract: registering a second account keeps
 * the first, and the newest registration becomes the active one.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { getServerEnv } from "@/server/config/env";

function loadDotEnv(): void {
  const path = join(process.cwd(), ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key !== "" && process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

function databaseConfigured(): boolean {
  try {
    const env = getServerEnv();
    return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
  } catch {
    return false;
  }
}

const HAS_DB = databaseConfigured();

// Live Supabase round trips; the default 5s is reached when the rest of the
// suite runs concurrently on a slow link.
describe.skipIf(!HAS_DB)(
  "github connection registration (live database)",
  { timeout: 20_000 },
  () => {
    let sessionId = "";

    afterAll(async () => {
      if (!sessionId) return;
      const { getDb } = await import("@/server/db/supabase");
      // Connections cascade with the session; the active-connection FK must not
      // block the delete.
      await getDb().from("app_sessions").delete().eq("id", sessionId);
    });

    it("returns the registered row and links the session in one statement", async () => {
      const { createSession } = await import("@/server/core/session");
      const { getDb } = await import("@/server/db/supabase");
      sessionId = (await createSession(true)).id;

      const { data, error } = await getDb().rpc("fn_register_github_connection", {
        p_session_id: sessionId,
        p_user_id: 123456789,
        p_login: "rpc-probe",
        p_token_ciphertext: "synthetic-ciphertext",
        p_token_iv: "synthetic-iv",
        p_scopes: ["repo"],
      });

      expect(error).toBeNull();
      const row = (data as { github_login: string }[] | null)?.[0];
      expect(row?.github_login).toBe("rpc-probe");

      const { data: linked } = await getDb()
        .from("app_sessions")
        .select("github_login, is_anonymous")
        .eq("id", sessionId)
        .single();

      expect(linked).toMatchObject({ github_login: "rpc-probe", is_anonymous: false });
    });

    it("keeps earlier accounts and activates the newest registration", async () => {
      const { getDb } = await import("@/server/db/supabase");

      const second = await getDb().rpc("fn_register_github_connection", {
        p_session_id: sessionId,
        p_user_id: 987654321,
        p_login: "rpc-probe-two",
        p_token_ciphertext: "synthetic-ciphertext-2",
        p_token_iv: "synthetic-iv-2",
        p_scopes: ["repo"],
      });
      expect(second.error).toBeNull();
      const secondId = (second.data as { id: string }[] | null)?.[0]?.id;
      expect(secondId).toBeTruthy();

      const { data: connections } = await getDb()
        .from("github_connections")
        .select("id, github_login")
        .eq("session_id", sessionId)
        .order("github_login");

      expect(connections).toHaveLength(2);
      expect(connections?.map((row) => row.github_login)).toEqual(["rpc-probe", "rpc-probe-two"]);

      const { data: session } = await getDb()
        .from("app_sessions")
        .select("active_connection_id, github_login")
        .eq("id", sessionId)
        .single();

      expect(session).toMatchObject({
        active_connection_id: secondId,
        github_login: "rpc-probe-two",
      });

      // Reconnecting an existing account updates it in place rather than adding
      // a third row, and it becomes active again.
      const again = await getDb().rpc("fn_register_github_connection", {
        p_session_id: sessionId,
        p_user_id: 123456789,
        p_login: "rpc-probe",
        p_token_ciphertext: "synthetic-ciphertext-updated",
        p_token_iv: "synthetic-iv-updated",
        p_scopes: ["repo", "read:org"],
      });
      expect(again.error).toBeNull();

      const { data: after } = await getDb()
        .from("app_sessions")
        .select("active_connection_id, github_login")
        .eq("id", sessionId)
        .single();

      expect(after?.github_login).toBe("rpc-probe");
      expect(after?.active_connection_id).not.toBe(secondId);

      const { data: rows } = await getDb()
        .from("github_connections")
        .select("github_login, token_ciphertext")
        .eq("session_id", sessionId);
      expect(rows).toHaveLength(2);
    });

    it("activates a chosen account and removing it deletes only its data", async () => {
      const { getDb } = await import("@/server/db/supabase");
      const db = getDb();

      const { data: connections } = await db
        .from("github_connections")
        .select("id, github_login")
        .eq("session_id", sessionId)
        .order("github_login");
      const first = connections?.find((row) => row.github_login === "rpc-probe");
      const second = connections?.find((row) => row.github_login === "rpc-probe-two");
      expect(first?.id).toBeTruthy();
      expect(second?.id).toBeTruthy();
      if (!first || !second) return;

      const activated = await db.rpc("fn_activate_github_connection", {
        p_session_id: sessionId,
        p_connection_id: second.id,
      });
      expect(activated.error).toBeNull();

      const { data: switched } = await db
        .from("app_sessions")
        .select("active_connection_id, github_login")
        .eq("id", sessionId)
        .single();
      expect(switched).toMatchObject({
        active_connection_id: second.id,
        github_login: "rpc-probe-two",
      });

      const repo = await db
        .from("repositories")
        .insert({
          session_id: sessionId,
          connection_id: second.id,
          github_repo_id: 555001,
          owner: "rpc-probe-two",
          name: "second-repo",
          full_name: "rpc-probe-two/second-repo",
          visibility: "private",
          default_branch: "main",
        })
        .select("id")
        .single();
      expect(repo.error).toBeNull();

      const removedChat = await db
        .from("chats")
        .insert({
          session_id: sessionId,
          repository_id: repo.data?.id,
          connection_id: second.id,
          title: "second account chat",
        })
        .select("id")
        .single();
      expect(removedChat.error).toBeNull();

      const keptChat = await db
        .from("chats")
        .insert({
          session_id: sessionId,
          connection_id: first.id,
          title: "first account chat",
        })
        .select("id")
        .single();
      expect(keptChat.error).toBeNull();

      const removal = await db.rpc("fn_remove_github_connection", {
        p_session_id: sessionId,
        p_connection_id: second.id,
      });
      expect(removal.error).toBeNull();
      expect((removal.data as Record<string, unknown>[] | null)?.[0]).toMatchObject({
        removed_repositories: 1,
        removed_chats: 1,
        next_connection_id: first.id,
      });

      const { data: afterRemove } = await db
        .from("app_sessions")
        .select("active_connection_id, github_login, is_anonymous")
        .eq("id", sessionId)
        .single();
      expect(afterRemove).toMatchObject({
        active_connection_id: first.id,
        github_login: "rpc-probe",
        is_anonymous: false,
      });

      const { data: remainingRepos } = await db
        .from("repositories")
        .select("id")
        .eq("session_id", sessionId);
      expect(remainingRepos).toHaveLength(0);

      const { data: remainingChats } = await db
        .from("chats")
        .select("id")
        .eq("session_id", sessionId);
      expect(remainingChats).toEqual([{ id: keptChat.data?.id }]);

      // Removing the last account resets the session to anonymous; its chats go
      // with it.
      const lastRemoval = await db.rpc("fn_remove_github_connection", {
        p_session_id: sessionId,
        p_connection_id: first.id,
      });
      expect(lastRemoval.error).toBeNull();
      expect((lastRemoval.data as Record<string, unknown>[] | null)?.[0]).toMatchObject({
        removed_chats: 1,
        next_connection_id: null,
      });

      const { data: anonymous } = await db
        .from("app_sessions")
        .select("active_connection_id, github_login, is_anonymous")
        .eq("id", sessionId)
        .single();
      expect(anonymous).toEqual({
        active_connection_id: null,
        github_login: null,
        is_anonymous: true,
      });
    });
  },
);
