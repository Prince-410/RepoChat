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
  const demo = await call(alice, "POST", "/api/v1/repositories/demo");
  if (demo.status === 201 && demo.json?.full_name) {
    repoId = demo.json.id;
    ok(
      `registered ${demo.json.full_name} (${demo.json.visibility}, branch ${demo.json.default_branch})`,
    );
    demo.json.status === "not_indexed"
      ? ok("status starts at not_indexed")
      : bad(`status is ${demo.json.status}`);
  } else {
    bad(`demo returned ${demo.status}: ${demo.text.slice(0, 300)}`);
  }

  const again = await call(alice, "POST", "/api/v1/repositories/demo");
  again.status === 201 && again.json?.id === repoId
    ? ok("registering the demo twice is idempotent")
    : bad(`second demo call returned ${again.status} id=${again.json?.id}`);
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
  missing.status === 404
    ? ok("rejects a repository GitHub does not have")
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
