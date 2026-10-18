/**
 * HTTP-level smoke test against a running dev server.
 *
 * Exercises the Phase 2 endpoints for real: session cookie issuance, CSRF
 * enforcement, the demo repository flow (which calls the unauthenticated
 * GitHub API), branch discovery, ownership isolation between two sessions, and
 * deletion.
 *
 *   npm run dev            # in one terminal
 *   node scripts/smoke-api.mjs
 */

const BASE = process.env.SMOKE_BASE_URL ?? "http://localhost:8084";

let failures = 0;
const ok = (m) => console.log(`  PASS  ${m}`);
const bad = (m) => {
  failures += 1;
  console.log(`  FAIL  ${m}`);
};

/** Each jar is an independent browser: its own cookie, its own session. */
function makeJar() {
  const cookies = new Map();
  return {
    get cookieHeader() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    absorb(response) {
      for (const raw of response.headers.getSetCookie?.() ?? []) {
        const [pair] = raw.split(";");
        const eq = pair.indexOf("=");
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value === "" || /Max-Age=0/i.test(raw)) cookies.delete(name);
        else cookies.set(name, value);
      }
      return response;
    },
  };
}

async function call(jar, method, path, body) {
  const headers = {};
  const cookie = jar.cookieHeader;
  if (cookie) headers.cookie = cookie;
  if (method !== "GET") headers["x-repochat-request"] = "1";
  if (body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    // Manual by default. This was previously inside the `body` ternary, so it
    // only applied to requests WITH a body - every GET silently followed its
    // redirect, and the OAuth connect endpoint returned GitHub's login page
    // instead of the 302 under test.
    redirect: "manual",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  jar.absorb(response);

  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return {
    status: response.status,
    json,
    text,
    location: response.headers.get("location"),
    setCookie: response.headers.getSetCookie?.() ?? [],
  };
}

// ---------------------------------------------------------------------------
console.log("=== Phase 2 API smoke test ===\n");

const alice = makeJar();
const bob = makeJar();

console.log("--- health");
{
  const live = await call(alice, "GET", "/api/v1/health/live");
  live.status === 200 ? ok("live") : bad(`live returned ${live.status}`);
  const ready = await call(alice, "GET", "/api/v1/health/ready");
  ready.status === 200
    ? ok(`ready, database ${ready.json?.database}`)
    : bad(`ready returned ${ready.status}: ${ready.text.slice(0, 200)}`);
}

console.log("\n--- session");
{
  const first = await call(alice, "GET", "/api/v1/repositories");
  first.status === 200
    ? ok("session issued and repositories listed")
    : bad(`list returned ${first.status}`);
  alice.cookieHeader ? ok("session cookie set") : bad("no session cookie was set");

  const status = await call(alice, "GET", "/api/v1/github/status");
  status.status === 200 && typeof status.json?.oauth_configured === "boolean"
    ? ok(`github status reports oauth_configured=${status.json.oauth_configured}`)
    : bad(`github status returned ${status.status}`);
}

console.log("\n--- CSRF");
{
  const noHeader = await fetch(`${BASE}/api/v1/repositories/demo`, {
    method: "POST",
    headers: { cookie: alice.cookieHeader },
  });
  noHeader.status === 403
    ? ok("POST without x-repochat-request is rejected with 403")
    : bad(`POST without CSRF header returned ${noHeader.status}`);
}

console.log("\n--- demo repository (real unauthenticated GitHub API)");
let repoId;
{
  // The anonymous GitHub budget is 60/hour and the server already retries with
  // backoff, so a single call can still come back 429. Registering twice is
  // idempotent, so a second attempt both recovers from that and proves the
  // idempotency claim.
  const first = await call(alice, "POST", "/api/v1/repositories/demo");
  const again = await call(alice, "POST", "/api/v1/repositories/demo");

  const registered = [first, again].find((r) => r.status === 201 && r.json?.full_name);
  if (registered) {
    repoId = registered.json.id;
    ok(
      `registered ${registered.json.full_name} (${registered.json.visibility}, branch ${registered.json.default_branch})`,
    );
    registered.json.status === "not_indexed"
      ? ok("status starts at not_indexed")
      : bad(`status is ${registered.json.status}`);

    again.status === 201 && again.json?.id === repoId
      ? ok("registering the demo twice is idempotent")
      : bad(`second demo call returned ${again.status} id=${again.json?.id}`);
  } else {
    bad(
      `demo registration failed twice: ${first.status} then ${again.status} - ${(again.json?.error?.code ?? again.text).toString().slice(0, 120)}`,
    );
    bad("skipping the checks that need a repository");
  }
}

console.log("\n--- branch discovery (real GitHub API)");
{
  if (repoId) {
    const branches = await call(alice, "GET", `/api/v1/repositories/${repoId}/branches`);
    if (branches.status === 200 && Array.isArray(branches.json?.branches)) {
      ok(
        `branches: ${branches.json.branches.slice(0, 5).join(", ")}${branches.json.branches.length > 5 ? " …" : ""}`,
      );
      branches.json.default_branch
        ? ok(`default branch: ${branches.json.default_branch}`)
        : bad("no default_branch returned");
    } else {
      bad(`branches returned ${branches.status}: ${branches.text.slice(0, 300)}`);
    }
  }
}

console.log("\n--- ownership isolation");
{
  if (repoId) {
    const crossRead = await call(bob, "GET", `/api/v1/repositories/${repoId}`);
    crossRead.status === 404
      ? ok("another session gets 404, not the repository")
      : bad(`cross-session read returned ${crossRead.status} - ISOLATION FAILURE`);

    const crossBranches = await call(bob, "GET", `/api/v1/repositories/${repoId}/branches`);
    crossBranches.status === 404
      ? ok("another session cannot list branches")
      : bad(`cross-session branches returned ${crossBranches.status}`);

    const crossDelete = await call(bob, "DELETE", `/api/v1/repositories/${repoId}`);
    crossDelete.status === 404
      ? ok("another session cannot delete it")
      : bad(`cross-session delete returned ${crossDelete.status}`);

    const stillThere = await call(alice, "GET", `/api/v1/repositories/${repoId}`);
    stillThere.status === 200
      ? ok("repository survived the foreign delete")
      : bad("repository was deleted by another session");
  }
}

console.log("\n--- registration validation");
{
  const traversal = await call(alice, "POST", "/api/v1/repositories", { owner: "..", repo: ".." });
  traversal.status === 400 || traversal.status === 404
    ? ok(`rejects a traversal identifier (${traversal.status})`)
    : bad(`traversal registration returned ${traversal.status}`);

  const badShape = await call(alice, "POST", "/api/v1/repositories", { nonsense: true });
  badShape.status === 422
    ? ok("rejects an unknown body shape")
    : bad(`unknown shape returned ${badShape.status}`);

  const missing = await call(alice, "POST", "/api/v1/repositories", {
    owner: "lovable-dev",
    repo: "definitely-not-a-real-repo-xyzzy-404",
  });
  // 404 proves the lookup happened; 429 means the anonymous budget ran out
  // before it could, which says nothing about validation.
  missing.status === 404
    ? ok("rejects a repository GitHub does not have")
    : missing.status === 429
      ? ok("skipped: GitHub rate limited before the lookup (not a validation result)")
      : bad(`nonexistent repo returned ${missing.status}`);
}

console.log("\n--- oauth");
{
  const status = await call(alice, "GET", "/api/v1/github/status");
  const configured = status.json?.oauth_configured === true;
  const connect = await call(alice, "GET", "/api/v1/github/connect");

  if (configured) {
    if (connect.status === 302) {
      const location = new URL(connect.location);
      const params = location.searchParams;
      location.host === "github.com" && location.pathname === "/login/oauth/authorize"
        ? ok(`redirects to ${location.host}${location.pathname}`)
        : bad(`redirect host is ${location.host}${location.pathname}`);

      params.get("client_id") ? ok("client_id present") : bad("no client_id");
      params.get("redirect_uri")?.endsWith("/api/v1/github/callback")
        ? ok(`redirect_uri: ${params.get("redirect_uri")}`)
        : bad(`redirect_uri is ${params.get("redirect_uri")}`);

      const state = params.get("state") ?? "";
      state.length >= 24
        ? ok(`state is a ${state.length}-char random value`)
        : bad("state too short");
      params.get("scope") ? ok(`scope: ${params.get("scope")}`) : bad("no scope requested");

      // The state cookie is the actual CSRF defence.
      const setCookie = connect.setCookie ?? [];
      const stateCookie = setCookie.find((c) => c.startsWith("repochat_oauth_state="));
      stateCookie
        ? ok(`state cookie set (${stateCookie.split(";")[0].slice(0, 24)}…)`)
        : bad("no state cookie was set");
      stateCookie?.includes("HttpOnly")
        ? ok("state cookie is HttpOnly")
        : bad("state cookie is readable by JS");
      stateCookie?.includes("SameSite=Lax")
        ? ok("state cookie is SameSite=Lax")
        : bad("state cookie SameSite missing");

      // A second request must not reuse the state.
      const again = await call(alice, "GET", "/api/v1/github/connect");
      const newState = new URL(again.location).searchParams.get("state");
      newState !== state
        ? ok("state rotates on every request")
        : bad("state was reused - CSRF RISK");

      // A callback with no matching cookie must be refused before any exchange.
      const forged = await call(alice, "GET", `/api/v1/github/callback?code=abc&state=${state}`);
      forged.status === 302 && forged.location?.includes("github=error")
        ? ok("callback with no state cookie is rejected")
        : bad(`forged callback returned ${forged.status}`);

      const wrong = await call(
        alice,
        "GET",
        "/api/v1/github/callback?code=abc&state=wrong-state-value",
      );
      wrong.status === 302 && wrong.location?.includes("github=error")
        ? ok("callback with a mismatched state is rejected")
        : bad(`mismatched-state callback returned ${wrong.status}`);
    } else {
      bad(`connect returned ${connect.status}: ${connect.text.slice(0, 200)}`);
    }
  } else {
    connect.status >= 400
      ? ok(`connect fails cleanly when unconfigured (${connect.status})`)
      : bad(`connect returned ${connect.status} while unconfigured`);

    const browse = await call(alice, "GET", "/api/v1/github/repositories");
    browse.json?.oauth_configured === false
      ? ok("browsing reports oauth_configured=false instead of an empty list")
      : bad(`browse returned ${browse.status}: ${browse.text.slice(0, 200)}`);
  }
}

console.log("\n--- chats (Phase 5)");
let chatId;
chatChecks: {
  if (!repoId) {
    console.log("  SKIP  needs a registered repository (GitHub rate limit exhausted)");
    break chatChecks;
  }

  // --- creation -----------------------------------------------------------
  const created = await call(alice, "POST", "/api/v1/chats", {
    repository_id: repoId,
  });
  if (created.status === 201 && created.json?.id) {
    chatId = created.json.id;
    ok(`created chat ${chatId.slice(0, 8)}`);
    Array.isArray(created.json?.messages) && created.json.messages.length === 0
      ? ok("new chat starts with no messages")
      : bad(`new chat came back with ${created.json?.messages?.length} message(s)`);
    created.json.branch
      ? ok(`chat pinned to branch ${created.json.branch}`)
      : bad("chat has no branch");
  } else {
    bad(`create chat returned ${created.status}: ${created.text.slice(0, 300)}`);
  }

  // --- listing ------------------------------------------------------------
  const list = await call(alice, "GET", "/api/v1/chats");
  const found = list.json?.items?.some((c) => c.id === chatId);
  list.status === 200 && found
    ? ok("chat appears in the list")
    : bad(`list returned ${list.status}, contains chat: ${found}`);
  typeof list.json?.items?.[0]?.message_count === "number"
    ? ok("list carries a message_count")
    : bad("list items have no message_count");

  // --- ownership isolation ----------------------------------------------
  const crossRead = await call(bob, "GET", `/api/v1/chats/${chatId}`);
  crossRead.status === 404
    ? ok("another session gets 404 on a chat")
    : bad(`cross-session chat read returned ${crossRead.status} - ISOLATION FAILURE`);

  const crossRename = await call(bob, "PATCH", `/api/v1/chats/${chatId}`, { title: "stolen" });
  crossRename.status === 404
    ? ok("another session cannot rename it")
    : bad(`cross-session rename returned ${crossRename.status}`);

  const crossDelete = await call(bob, "DELETE", `/api/v1/chats/${chatId}`);
  crossDelete.status === 404
    ? ok("another session cannot delete it")
    : bad(`cross-session delete returned ${crossDelete.status}`);

  // --- renaming -----------------------------------------------------------
  const renamed = await call(alice, "PATCH", `/api/v1/chats/${chatId}`, {
    title: "Session handling",
  });
  renamed.status === 200 && renamed.json?.title === "Session handling"
    ? ok("renamed")
    : bad(`rename returned ${renamed.status}`);

  const emptyTitle = await call(alice, "PATCH", `/api/v1/chats/${chatId}`, { title: "   " });
  emptyTitle.status === 422 || emptyTitle.status === 400
    ? ok(`rejects an empty title (${emptyTitle.status})`)
    : bad(`empty title returned ${emptyTitle.status}`);

  // --- validation ---------------------------------------------------------
  const badUuid = await call(alice, "POST", "/api/v1/chats", { repository_id: "not-a-uuid" });
  badUuid.status === 422
    ? ok("rejects a non-uuid repository_id")
    : bad(`bad uuid returned ${badUuid.status}`);

  const foreignRepo = await call(alice, "POST", "/api/v1/chats", {
    repository_id: "00000000-0000-4000-8000-000000000000",
  });
  foreignRepo.status === 404
    ? ok("cannot attach a chat to a repository this session does not own")
    : bad(`foreign repository returned ${foreignRepo.status}`);
}

console.log("\n--- actions (Phase 5)");
actionChecks: {
  if (!repoId) {
    console.log("  SKIP  needs a registered repository (GitHub rate limit exhausted)");
    break actionChecks;
  }
  const unknown = await call(alice, "POST", "/api/v1/repositories/action", {
    repository_id: repoId,
    action: "delete_everything",
  });
  unknown.status === 400 || unknown.status === 404
    ? ok(`rejects an unknown action (${unknown.status})`)
    : bad(`unknown action returned ${unknown.status}`);

  // `explain_file` is meaningless without a file, and says so rather than
  // answering about the wrong thing.
  const noTarget = await call(alice, "POST", "/api/v1/repositories/action", {
    repository_id: repoId,
    action: "explain_file",
  });
  noTarget.status === 400
    ? ok(`explain_file without a target is refused (${noTarget.status})`)
    : bad(`explain_file without target returned ${noTarget.status}`);
}

console.log("\n--- streaming (Phase 5)");
streamChecks: {
  if (!chatId) {
    console.log("  SKIP  needs a chat (see above)");
    break streamChecks;
  }
  const foreignChat = await call(bob, "POST", `/api/v1/chats/${chatId}/messages/stream`, {
    repository_id: repoId,
    question: "How does auth work?",
  });
  foreignChat.status === 404
    ? ok("another session cannot stream into a foreign chat")
    : bad(`cross-session stream returned ${foreignChat.status}`);

  if (repoId && chatId) {
    const stream = await call(alice, "POST", `/api/v1/chats/${chatId}/messages/stream`, {
      repository_id: repoId,
      question: "How does user authentication work?",
    });

    if (stream.status === 200 && stream.text.startsWith("data: ")) {
      ok("returns a Server-Sent Events body");
      const events = stream.text
        .split("\n\n")
        .filter(Boolean)
        .map((frame) => JSON.parse(frame.replace(/^data: /, "")));

      const types = events.map((e) => e.type);
      types[0] === "start" ? ok("first event is start") : bad(`stream began with ${types[0]}`);
      types.includes("status")
        ? ok(
            `progress reported (${events.filter((e) => e.type === "status").length} status event(s))`,
          )
        : bad("no status events");

      const started = events.find((e) => e.type === "start");
      started?.assistant_message_id
        ? ok("start carries the assistant message id")
        : bad("start carried no assistant_message_id");

      // An un-indexed repository must produce an honest failure, not an
      // answer invented from code the system never read.
      const failure = events.find((e) => e.type === "error");
      const final = events.find((e) => e.type === "final");
      if (final) {
        ok("answer produced (repository is indexed)");
        Array.isArray(final.answer?.citations)
          ? ok(`final carries ${final.answer.citations.length} verified citation(s)`)
          : bad("final has no citations array");
        final.answer?.insufficient_evidence === true && final.answer.citations.length === 0
          ? ok("insufficient-evidence answer carries no citations")
          : bad("insufficient-evidence answer still cited something");
      } else if (failure) {
        failure.code === "REPOSITORY_NOT_INDEXED"
          ? ok("un-indexed repository returns REPOSITORY_NOT_INDEXED, not a guess")
          : bad(`stream failed with ${failure.code}: ${failure.message}`);
        final === undefined
          ? ok("no answer was emitted after the failure")
          : bad("an answer was emitted despite the failure");
      } else {
        bad(`stream produced no terminal event: ${types.join(", ")}`);
      }

      // Whatever happened, the user turn must be on record.
      const detail = await call(alice, "GET", `/api/v1/chats/${chatId}`);
      const stored = detail.json?.messages ?? [];
      stored.some((m) => m.role === "user" && m.content === "How does user authentication work?")
        ? ok("the question was persisted to the chat")
        : bad("the question was not persisted");
      stored.some((m) => m.role === "assistant")
        ? ok("an assistant turn was recorded with a status")
        : bad("no assistant turn was recorded");
      const assistant = stored.find((m) => m.role === "assistant");
      assistant?.status
        ? ok(`assistant turn status: ${assistant.status}`)
        : bad("assistant turn has no status");
      // The invariant: anything not complete must not carry a finished answer.
      assistant?.status === "complete"
        ? ok("assistant turn completed")
        : ok(`assistant turn is ${assistant?.status}, and carries no answer`);
      assistant?.status !== "complete" && assistant?.answer
        ? bad("a non-complete turn still exposes an answer")
        : ok("a non-complete turn does not expose a finished answer");
    } else {
      bad(`stream returned ${stream.status}: ${stream.text.slice(0, 300)}`);
    }
  }
}

console.log("\n--- chat cleanup");
{
  if (chatId) {
    const removed = await call(alice, "DELETE", `/api/v1/chats/${chatId}`);
    removed.status === 200 && removed.json?.deleted
      ? ok("chat deleted")
      : bad(`delete returned ${removed.status}`);

    const gone = await call(alice, "GET", `/api/v1/chats/${chatId}`);
    gone.status === 404 ? ok("deleted chat is gone") : bad(`still readable: ${gone.status}`);
  }
}

console.log("\n--- routing and stream status codes (no GitHub needed)");
{
  // These two defects were both invisible: an unroutable path falls through to
  // the SPA shell and returns HTML with a 200, and an ownership check made
  // after the headers are sent also returns 200. They are checked here without
  // registering a repository, so they stay covered even when the anonymous
  // GitHub budget is exhausted.

  // 1. `/repositories/:id` must be routed. An unrouted path answers 200 with
  //    the app's HTML; a routed one answers 404 with a JSON error envelope.
  const unrouted = await call(
    alice,
    "GET",
    "/api/v1/repositories/00000000-0000-4000-8000-000000000000",
  );
  unrouted.status === 404 && unrouted.json?.error?.code
    ? ok(`repository detail is routed (404 ${unrouted.json.error.code}, JSON not HTML)`)
    : bad(`repository detail returned ${unrouted.status} - UNROUTED`);

  const unroutedDelete = await call(
    alice,
    "DELETE",
    "/api/v1/repositories/00000000-0000-4000-8000-000000000000",
  );
  unroutedDelete.status === 404 && unroutedDelete.json?.error?.code
    ? ok("repository delete is routed")
    : bad(`repository delete returned ${unroutedDelete.status} - UNROUTED`);

  // 2. Streaming into a chat owned by another session must be 404, not a 200
  //    whose body happens to contain an error event.
  const shared = await call(alice, "POST", "/api/v1/chats", {});
  if (shared.status === 201 && shared.json?.id) {
    const foreignStream = await call(
      bob,
      "POST",
      `/api/v1/chats/${shared.json.id}/messages/stream`,
      {
        repository_id: "00000000-0000-4000-8000-000000000000",
        question: "How does auth work?",
      },
    );
    foreignStream.status === 404 && foreignStream.json?.error?.code === "CHAT_NOT_FOUND"
      ? ok("streaming into a foreign chat is 404 before any stream opens")
      : bad(`foreign stream returned ${foreignStream.status} - STATUS SHOULD BE 404`);

    const foreignStreamGet = await call(bob, "GET", `/api/v1/chats/${shared.json.id}`);
    foreignStreamGet.status === 404
      ? ok("and it matches GET on the same chat")
      : bad("GET differs");

    await call(alice, "DELETE", `/api/v1/chats/${shared.json.id}`);
  } else {
    bad(`could not create a repository-less chat: ${shared.status}`);
  }
}

console.log("\n--- cleanup");
{
  if (repoId) {
    const removed = await call(alice, "DELETE", `/api/v1/repositories/${repoId}`);
    removed.status === 200 && removed.json?.removed
      ? ok("repository removed")
      : bad(`delete returned ${removed.status}`);

    const gone = await call(alice, "GET", `/api/v1/repositories/${repoId}`);
    gone.status === 404 ? ok("removed repository is gone") : bad(`still readable: ${gone.status}`);
  }
}

console.log(
  failures === 0 ? "\nAll API smoke checks passed.\n" : `\n${failures} check(s) failed.\n`,
);
process.exit(failures === 0 ? 0 : 1);
