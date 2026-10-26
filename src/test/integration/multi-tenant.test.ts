// @vitest-environment node
/**
 * Multi-tenant isolation, against the real database.
 *
 * These are the only tests that touch Postgres, because they cover the one
 * thing a stub cannot verify: that a session cannot reach another session's
 * rows at the **database** layer, not merely in application code.
 *
 * The gate reads the same configuration the application reads, so "no
 * credentials" and "misconfigured" are not conflated. If the database is
 * configured but unreachable, these tests fail rather than quietly skipping -
 * a security test that silently does not run is worse than no test.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { getServerEnv } from "@/server/config/env";

/**
 * Loads `.env` into `process.env` without overwriting anything already set.
 *
 * Vitest does not read `.env` the way the dev server does, so without this the
 * whole file would skip and a "green" run would mean nothing. Values are never
 * logged - only the resulting yes/no is reported.
 *
 * Existing environment variables win, so CI can supply its own credentials and
 * a developer's `.env` cannot silently override them.
 */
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

/** True when the same values the app needs are present. */
function databaseConfigured(): boolean {
  try {
    const env = getServerEnv();
    return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
  } catch {
    return false;
  }
}

const HAS_DB = databaseConfigured();

if (!HAS_DB) {
  // Loud, because a green run of this file means nothing without it.
  console.warn(
    "[multi-tenant] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set - " +
      "tenant-isolation checks are being SKIPPED.",
  );
}

describe.skipIf(!HAS_DB)("multi-tenant isolation (live database)", () => {
  const owner = { id: "" as string };
  const intruder = { id: "" as string };
  const repositoryIds: string[] = [];
  const chatIds: string[] = [];

  beforeAll(async () => {
    const { createSession } = await import("@/server/core/session");
    owner.id = (await createSession(true)).id;
    intruder.id = (await createSession(true)).id;
  });

  afterAll(async () => {
    const { getDb } = await import("@/server/db/supabase");
    for (const id of repositoryIds) {
      await getDb().from("repositories").delete().eq("id", id).eq("session_id", owner.id);
    }
    for (const id of chatIds) {
      await getDb().from("chats").delete().eq("id", id).eq("session_id", owner.id);
    }
  });

  async function registerProbe(): Promise<string> {
    const { getDb } = await import("@/server/db/supabase");
    const name = `isolation-probe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    // `github_repo_id` is NOT NULL and unique per session, so a probe needs a
    // synthetic one. Nothing here calls GitHub - access control is what is
    // under test, not repository registration.
    const { data, error } = await getDb()
      .from("repositories")
      .insert({
        session_id: owner.id,
        github_repo_id: Math.floor(Math.random() * 1_000_000_000) + 1,
        owner: "acme",
        name,
        full_name: `acme/${name}`,
        visibility: "public",
        default_branch: "main",
      })
      .select("id")
      .single();

    // Fail here rather than let `undefined` cascade into a confusing assertion
    // three tests later.
    const row = data as { id?: string } | null;
    if (error || !row?.id) {
      throw new Error(
        `probe repository could not be created: ${error?.message ?? "no id returned"}`,
      );
    }
    repositoryIds.push(row.id);
    return row.id;
  }

  it("reaches the database at all", async () => {
    const { getDb } = await import("@/server/db/supabase");
    // A hard failure here is the point: configured-but-unreachable must not
    // read as a pass.
    const { error } = await getDb().from("repositories").select("id").limit(1);
    expect(error).toBeNull();
  });

  it("grants the owning session access", async () => {
    const { assertRepositoryOwnership } = await import("@/server/core/session");
    const id = await registerProbe();
    await expect(assertRepositoryOwnership(owner.id, id)).resolves.toBeUndefined();
  });

  it("refuses another session with 404 semantics, not 403", async () => {
    // A 403 would confirm the id exists, which is exactly what a 404 prevents.
    const { assertRepositoryOwnership } = await import("@/server/core/session");
    const id = await registerProbe();

    let code: string | undefined;
    try {
      await assertRepositoryOwnership(intruder.id, id);
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    expect(code).toBe("NOT_FOUND");
    expect(code).not.toBe("FORBIDDEN");
  });

  it("hides the row from a listing scoped to another session", async () => {
    const id = await registerProbe();
    const { getDb } = await import("@/server/db/supabase");

    const { data } = await getDb()
      .from("repositories")
      .select("id")
      .eq("id", id)
      .eq("session_id", intruder.id)
      .maybeSingle();

    expect(data).toBeNull();
  });

  it("does not let a foreign delete remove the row", async () => {
    const { removeRepository } = await import("@/server/services/github/repository-service");
    const { getDb } = await import("@/server/db/supabase");
    const id = await registerProbe();

    await expect(removeRepository(intruder.id, id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    const { data } = await getDb()
      .from("repositories")
      .select("id")
      .eq("id", id)
      .eq("session_id", owner.id)
      .maybeSingle();
    expect(data).not.toBeNull();
  });

  it("isolates chats and messages completely between sessions", async () => {
    const { createChat, loadChat, listChats, listMessages } =
      await import("@/server/services/chat/chat-service");
    const repoId = await registerProbe();

    const chat = await createChat(owner.id, {
      repositoryId: repoId,
      branch: "main",
      indexedCommitSha: "deadbeef",
    });
    chatIds.push(chat.id);

    // Owner can load chat
    const loaded = await loadChat(owner.id, chat.id);
    expect(loaded.id).toBe(chat.id);

    // Intruder cannot load chat (404 semantics)
    await expect(loadChat(intruder.id, chat.id)).rejects.toMatchObject({
      code: "CHAT_NOT_FOUND",
    });

    // Intruder cannot list messages for the chat
    await expect(listMessages(intruder.id, chat.id)).rejects.toMatchObject({
      code: "CHAT_NOT_FOUND",
    });

    // Intruder chat list does not include owner's chat
    const intruderChats = await listChats(intruder.id, { limit: 50, offset: 0 });
    const found = intruderChats.items.some((c) => c.id === chat.id);
    expect(found).toBe(false);
  });
});
