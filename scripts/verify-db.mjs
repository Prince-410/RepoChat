/**
 * Integration smoke test against the real database.
 *
 * Writes real rows, uses a real embedding from the configured provider, and
 * exercises the real RPCs — then deletes everything it created. It verifies the
 * things unit tests cannot: that pgvector round-trips, that retrieval returns
 * the right rows, that one session cannot read another's chunks, and that a
 * queued job is claimed exactly once.
 *
 *   npm run verify:db
 *
 * Requires a migrated database and a working embedding provider.
 */

import { readFileSync } from "node:fs";
const env = {};
for (const line of readFileSync(".env", "utf8").split("\n")) {
  const m = /^([A-Z_0-9]+)=(.*)$/.exec(line.trim());
  if (m) env[m[1]] = m[2].trim();
}
const base = env.SUPABASE_URL.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
const H = {
  apikey: env.SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
  "Content-Type": "application/json",
  // PostgREST returns an empty body on INSERT unless the row is asked for.
  Prefer: "return=representation",
};
const post = (p, b) =>
  fetch(`${base}/rest/v1/${p}`, { method: "POST", headers: H, body: JSON.stringify(b) });
const del = (p) => fetch(`${base}/rest/v1/${p}`, { method: "DELETE", headers: H });

const ok = (m) => console.log(`  PASS  ${m}`);
const bad = (m) => console.log(`  FAIL  ${m}`);

// 1. session
const session = (await (await post("app_sessions", { is_anonymous: true })).json())[0];
ok(`app_sessions insert -> ${session.id.slice(0, 8)}…`);

// 2. repository
const repo = (
  await (
    await post("repositories", {
      session_id: session.id,
      github_repo_id: 999999,
      owner: "prince",
      name: "verify-repo",
      full_name: "prince/verify-repo",
      visibility: "public",
      default_branch: "main",
      status: "ready",
      indexed_commit_sha: "deadbeef",
      is_demo: true,
    })
  ).json()
)[0];
ok(`repositories insert -> ${repo.id.slice(0, 8)}…`);

// 3. file
const file = (
  await (
    await post("code_files", {
      repository_id: repo.id,
      branch: "main",
      commit_sha: "deadbeef",
      path: "app/auth.py",
      language: "python",
      size_bytes: 120,
      line_count: 4,
      content_hash: "abc123",
    })
  ).json()
)[0];
ok(`code_files insert -> ${file.id.slice(0, 8)}…`);

// 4. a REAL embedding from the configured provider
const embRes = await fetch(`${env.EMBEDDING_BASE_URL.replace(/\/+$/, "")}/embeddings`, {
  method: "POST",
  headers: { Authorization: `Bearer ${env.EMBEDDING_API_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    model: env.EMBEDDING_MODEL,
    input: "def login(user, password):",
    dimensions: 1536,
  }),
});
const embedding = (await embRes.json()).data[0].embedding;
ok(`real embedding obtained (${embedding.length} dims)`);

// 5. chunk with that vector - this is the test that matters
const chunkRes = await post("code_chunks", {
  file_id: file.id,
  repository_id: repo.id,
  session_id: session.id,
  branch: "main",
  commit_sha: "deadbeef",
  path: "app/auth.py",
  language: "python",
  chunk_index: 0,
  start_line: 1,
  end_line: 4,
  symbol_name: "login",
  symbol_kind: "function",
  text: "def login(user, password):\n    session_token = create_token(user)\n    return session_token",
  embedding: `[${embedding.join(",")}]`,
  embedding_model: env.EMBEDDING_MODEL,
  embedding_version: env.EMBEDDING_VERSION,
});
if (chunkRes.ok) {
  ok("code_chunks insert with real vector -> pgvector round-trip works");
} else {
  bad(`code_chunks insert failed: ${(await chunkRes.text()).slice(0, 200)}`);
}

// 6. fn_match_chunks - vector retrieval, scoped to the session
const vec = await post("rpc/fn_match_chunks", {
  p_session_id: session.id,
  p_repository_id: repo.id,
  p_branch: "main",
  p_commit_sha: "deadbeef",
  p_embedding: `[${embedding.join(",")}]`,
  p_top_k: 5,
});
if (vec.ok) {
  const rows = await vec.json();
  rows.length === 1
    ? ok(`fn_match_chunks -> ${rows.length} row, similarity ${rows[0].similarity.toFixed(4)}`)
    : bad(`fn_match_chunks returned ${rows.length} rows, expected 1`);
} else {
  bad(`fn_match_chunks failed: ${(await vec.text()).slice(0, 200)}`);
}

// 7. fn_search_chunks_lexical - the function that broke, now fixed
const lex = await post("rpc/fn_search_chunks_lexical", {
  p_session_id: session.id,
  p_repository_id: repo.id,
  p_branch: "main",
  p_commit_sha: "deadbeef",
  p_query: "create_token",
  p_top_k: 5,
});
if (lex.ok) {
  const rows = await lex.json();
  rows.length === 1
    ? ok(`fn_search_chunks_lexical -> ${rows.length} row, rank ${rows[0].similarity.toFixed(4)}`)
    : bad(`fn_search_chunks_lexical returned ${rows.length} rows, expected 1`);
} else {
  bad(`fn_search_chunks_lexical failed: ${(await lex.text()).slice(0, 250)}`);
}

// 8. malformed query must not throw
const junk = await post("rpc/fn_search_chunks_lexical", {
  p_session_id: session.id,
  p_repository_id: repo.id,
  p_branch: "main",
  p_commit_sha: "deadbeef",
  p_query: 'foo & | "unclosed',
  p_top_k: 5,
});
junk.ok
  ? ok("malformed search query degrades gracefully")
  : bad(`malformed query errored: ${(await junk.text()).slice(0, 160)}`);

// 9. cross-session isolation
const other = (await (await post("app_sessions", { is_anonymous: true })).json())[0];
const leak = await post("rpc/fn_match_chunks", {
  p_session_id: other.id,
  p_repository_id: repo.id,
  p_branch: "main",
  p_commit_sha: "deadbeef",
  p_embedding: `[${embedding.join(",")}]`,
  p_top_k: 5,
});
const leaked = leak.ok ? (await leak.json()).length : -1;
leaked === 0
  ? ok("cross-session isolation: another session reads 0 rows")
  : bad(`ISOLATION FAILURE: other session read ${leaked} rows`);

// 10. atomic job claim
const job = (
  await (
    await post("index_jobs", {
      repository_id: repo.id,
      session_id: session.id,
      branch: "main",
      target_commit_sha: "deadbeef",
      status: "queued",
    })
  ).json()
)[0];
const claim1 = await (await post("rpc/fn_claim_index_jobs", { p_limit: 5 })).json();
const claim2 = await (await post("rpc/fn_claim_index_jobs", { p_limit: 5 })).json();
const claimed1 = claim1.some((j) => j.id === job.id);
const claimed2 = claim2.some((j) => j.id === job.id);
claimed1 && !claimed2
  ? ok("fn_claim_index_jobs: claimed exactly once, not double-processed")
  : bad(`claim failed: first=${claimed1} second=${claimed2}`);

// cleanup
await del(`index_jobs?repository_id=eq.${repo.id}`);
await del(`repositories?id=eq.${repo.id}`);
await del(`app_sessions?id=in.(${session.id},${other.id})`);
ok("cleanup done");
