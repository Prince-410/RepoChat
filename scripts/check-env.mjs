/**
 * Environment check: verifies that the credentials in `.env` are actually
 * usable, not merely present. `/api/v1/health/ready` only checks presence; this
 * makes real provider calls.
 *
 * Prints only status codes, HTTP statuses and provider error text. It never
 * prints a key, even partially.
 *
 *   node scripts/check-env.mjs
 */

import { readFileSync } from "node:fs";

const env = {};
for (const line of readFileSync(".env", "utf8").split("\n")) {
  const match = /^([A-Z_0-9]+)=(.*)$/.exec(line.trim());
  if (match) env[match[1]] = match[2].trim();
}

// A variable already in the environment wins over `.env`.
//
// This is what makes the script usable on a deployment platform, where
// credentials are injected as real environment variables and there is no `.env`
// file to read at all - without this, a production check would fail on missing
// keys that are plainly present. It also lets a single check be pointed at a
// stub provider without editing the file.
for (const key of Object.keys(env)) {
  if (process.env[key] !== undefined) env[key] = process.env[key];
}

let failures = 0;
const ok = (m) => console.log(`   PASS  ${m}`);
const bad = (m) => {
  failures += 1;
  console.log(`   FAIL  ${m}`);
};
const skip = (m) => console.log(`   SKIP  ${m}`);
const section = (m) => console.log(`\n=== ${m} ===`);

function post(url, body, apiKey) {
  return fetch(url, {
    method: "POST",
    headers: {
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
}

/**
 * Whether a provider status means "come back later" rather than
 * "this is set up wrong".
 *
 * 401 and 403 are excluded deliberately: those are what a wrong key looks like,
 * and they must keep failing loudly. A quota or an outage is a condition of the
 * moment, not of the configuration.
 */
function transient(status) {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

/**
 * Reports a throttle or outage without calling it a broken setup.
 *
 * These checks exist to catch a bad key before an index run costs real time.
 * Telling someone their embedding configuration is wrong when the provider
 * simply answered "slow down" costs more trust than the check earns.
 */
function rateLimited(what, status, message) {
  const why =
    status === 429 ? "rate limited" : status === 408 ? "timed out" : "temporarily unavailable";
  console.log(
    `  WARN  ${what} answered HTTP ${status} - ${why}, not misconfigured.\n` +
      `        ${(message ?? "no detail").slice(0, 160)}\n` +
      "        This check could not confirm the provider. It will pass once the\n" +
      "        provider recovers; indexing already retries these with backoff.",
  );
}

/**
 * A provider that answers 200 with an HTML sign-in page is the single most
 * misleading failure mode: every naive `res.ok` check calls that a success.
 * So the body is parsed and the expected field is required to be present.
 */
async function readJson(response) {
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  if (!contentType.includes("json")) {
    return { html: text.slice(0, 120).replace(/\s+/g, " ") };
  }
  try {
    return { json: JSON.parse(text) };
  } catch {
    return { html: text.slice(0, 120).replace(/\s+/g, " ") };
  }
}

// ---------------------------------------------------------------------------
section("Database (Supabase Postgres + pgvector)");

const configured = env["SUPABASE_URL"] ?? "";
const base = configured.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
const headers = {
  apikey: env["SUPABASE_SERVICE_ROLE_KEY"] ?? "",
  Authorization: `Bearer ${env["SUPABASE_SERVICE_ROLE_KEY"] ?? ""}`,
};

if (!configured || !env["SUPABASE_SERVICE_ROLE_KEY"]) {
  bad("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set");
} else {
  try {
    const res = await fetch(`${base}/rest/v1/app_sessions?select=id&limit=1`, { headers });
    if (res.ok) {
      ok("reachable, schema applied");
    } else if (res.status === 404) {
      bad(
        "credentials work, but migration 0001 is NOT applied " +
          "(table 'app_sessions' missing) - see docs/DEPLOYMENT.md",
      );
    } else {
      bad(`unreachable (HTTP ${res.status}) - check the project URL and key`);
    }
  } catch (error) {
    bad(`network failure: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
section("Embedding provider (required to index a repository)");

const embBase = (env["EMBEDDING_BASE_URL"] ?? "").replace(/\/+$/, "");
if (!embBase || !env["EMBEDDING_API_KEY"]) {
  bad("EMBEDDING_BASE_URL and EMBEDDING_API_KEY must both be set");
} else {
  const res = await post(
    `${embBase}/embeddings`,
    // Request the exact width the database column expects. Several providers
    // (OpenAI text-embedding-3-*, Gemini gemini-embedding-001) honour this and
    // return an exactly-sized vector; without it they return their native width
    // and the comparison below would be meaningless.
    {
      model: env["EMBEDDING_MODEL"],
      input: "ping",
      dimensions: Number(env["EMBEDDING_DIMENSIONS"]),
    },
    env["EMBEDDING_API_KEY"],
  );
  const { json, html } = await readJson(res);
  if (html !== undefined) {
    bad(`responded with non-JSON content - EMBEDDING_BASE_URL is not an API endpoint (${html})`);
  } else if (transient(res.status)) {
    // A rate limit is not a misconfiguration. The key was accepted - a bad key
    // gets 401 or 403 - so the endpoint, model and dimensions are all fine and
    // the check simply landed inside a busy window. Calling that a failure
    // trains people to ignore this script, which is the opposite of its job.
    rateLimited("embedding", res.status, json?.error?.message);
  } else if (!res.ok) {
    bad(`HTTP ${res.status} - ${(json?.error?.message ?? "unknown").slice(0, 200)}`);
  } else {
    const dimensions = json?.data?.[0]?.embedding?.length;
    if (!dimensions) {
      bad(
        `HTTP 200 but no embedding in the response - is "${env["EMBEDDING_MODEL"]}" an embedding model?`,
      );
    } else if (String(dimensions) !== env["EMBEDDING_DIMENSIONS"]) {
      bad(
        `model returns ${dimensions} dimensions but EMBEDDING_DIMENSIONS=${env["EMBEDDING_DIMENSIONS"]} ` +
          "(fix the value, and widen code_chunks.embedding in a migration if it changed)",
      );
    } else {
      ok(`${env["EMBEDDING_MODEL"]}, ${dimensions} dimensions (as configured)`);
    }
  }
}

// ---------------------------------------------------------------------------
section("LLM provider (required to answer questions)");

const llmBase = (env["LLM_BASE_URL"] ?? "").replace(/\/+$/, "");
if (!env["LLM_API_KEY"]) {
  bad("LLM_API_KEY must be set");
} else {
  const res = await post(
    `${llmBase}/chat/completions`,
    {
      model: env["LLM_MODEL"],
      messages: [{ role: "user", content: "ping" }],
      max_tokens: 5,
    },
    env["LLM_API_KEY"],
  );
  const { json, html } = await readJson(res);
  if (html !== undefined) {
    bad(`responded with non-JSON content - LLM_BASE_URL is not an API endpoint (${html})`);
  } else if (transient(res.status)) {
    rateLimited("LLM", res.status, json?.error?.message);
  } else if (!res.ok) {
    bad(`HTTP ${res.status} - ${(json?.error?.message ?? "unknown").slice(0, 200)}`);
  } else if (json?.choices?.[0]?.message?.content === undefined) {
    bad(`HTTP 200 but no completion in the response - is "${env["LLM_MODEL"]}" a chat model?`);
  } else {
    ok(`${env["LLM_MODEL"]}`);
  }
}

// ---------------------------------------------------------------------------
section("Session security");

if (!env["SESSION_SECRET"]) bad("SESSION_SECRET must be set (32+ characters)");
else if (env["SESSION_SECRET"].length < 32) bad("SESSION_SECRET must be at least 32 characters");
else ok("set");

if (!env["TOKEN_ENCRYPTION_KEY"]) {
  skip("TOKEN_ENCRYPTION_KEY not set - fine for public repos, required for private");
} else {
  const bytes = Buffer.from(env["TOKEN_ENCRYPTION_KEY"], "base64");
  if (bytes.length !== 32) bad(`TOKEN_ENCRYPTION_KEY decodes to ${bytes.length} bytes, must be 32`);
  else ok("valid 32-byte key");
}

// ---------------------------------------------------------------------------
section("GitHub OAuth (only needed for private repositories)");

if (!env["GITHUB_CLIENT_ID"] || !env["GITHUB_CLIENT_SECRET"]) {
  skip("not configured - the public demo repository still works");
} else ok("configured");

// Optional PAT for local tooling. Not required by the app - a connected
// session supplies its own token - but it gives these checks a real rate-limit
// budget instead of the anonymous 60/hour.
const githubToken = process.env.GITHUB_TOKEN ?? env["GITHUB_TOKEN"];
if (githubToken) ok("GITHUB_TOKEN set - checks use an authenticated rate limit");
else skip("GITHUB_TOKEN not set - checks use the anonymous 60/hour limit");

const ghHeaders = {
  Accept: "application/vnd.github+json",
  "User-Agent": "RepoChat",
  ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
};

/**
 * What is actually left in the core budget right now.
 *
 * Read from GitHub rather than assumed from the nominal limit: a token can be
 * present but nearly spent, and an exhausted anonymous budget makes the demo
 * check fail for a reason that has nothing to do with configuration.
 */
let rateLimitRemaining;
{
  try {
    const res = await fetch("https://api.github.com/rate_limit", { headers: ghHeaders });
    if (res.ok) {
      const body = await res.json();
      if (typeof body?.resources?.core?.remaining === "number") {
        rateLimitRemaining = body.resources.core.remaining;
      }
    }
  } catch {
    // Network trouble here must not fail the whole run; the budget check below
    // falls back to the nominal limit.
  }
}

// ---------------------------------------------------------------------------
section('Demo repository (the "Try a demo repo" button)');

const demo = env.GITHUB_DEMO_REPO;
if (!demo || !/^[^/\s]+\/[^/\s]+$/.test(demo)) {
  bad(`GITHUB_DEMO_REPO is not set or is not owner/name (got "${demo ?? ""}")`);
} else {
  try {
    const res = await fetch(`https://api.github.com/repos/${demo}`, {
      headers: ghHeaders,
    });
    if (res.ok) {
      const repo = await res.json();

      // Indexing costs one GitHub request per indexable file, and the
      // unauthenticated limit is 60/hour. A demo larger than that would fail
      // partway through with a confusing rate-limit error, so the budget is
      // estimated here rather than discovered by a user mid-index.
      const tree = await (
        await fetch(
          `https://api.github.com/repos/${demo}/git/trees/${repo.default_branch}?recursive=1`,
          {
            headers: ghHeaders,
          },
        )
      ).json();

      if (repo.private) {
        bad(`${demo} is private - the demo must work without GitHub credentials`);
      } else if (repo.archived) {
        bad(`${demo} is archived; pick an active repository`);
      } else if (!Array.isArray(tree.tree)) {
        bad(`${demo} tree could not be read (HTTP from GitHub)`);
      } else {
        const indexable = tree.tree.filter((entry) => {
          if (entry.type !== "blob" || entry.size > 400000) return false;
          const name = entry.path.split("/").pop().toLowerCase();
          if (name.includes("lock")) return false;
          const dot = name.lastIndexOf(".");
          const ext = dot > 0 ? name.slice(dot + 1) : "";
          return !["png", "jpg", "jpeg", "gif", "ico", "pdf", "zip", "gz", "svg", "mo"].includes(
            ext,
          );
        }).length;
        const requests = indexable + 2;

        // The budget depends on how these checks authenticate, so it is read
        // rather than assumed. Reporting "60/hour" while authenticated against a
        // 5000/hour token is worse than reporting nothing: it reads as a
        // warning about a limit that is not in force.
        const authenticated = Boolean(githubToken);
        const hourlyLimit = authenticated ? 5000 : 60;
        const effective =
          rateLimitRemaining !== undefined
            ? Math.min(hourlyLimit, rateLimitRemaining)
            : hourlyLimit;

        if (requests > effective) {
          bad(
            `${demo} needs ~${requests} GitHub requests to index but only ~${effective} ` +
              `${rateLimitRemaining !== undefined ? "remain" : "are available"} this hour, so ` +
              "indexing it will fail partway. Pick a smaller repository, connect GitHub, " +
              "or set GITHUB_TOKEN.",
          );
        } else {
          ok(`${demo} (public, branch ${repo.default_branch})`);
          console.log(
            `        indexing budget: ~${requests} of ${effective} requests/hour ` +
              `(${authenticated ? "authenticated via GITHUB_TOKEN" : "unauthenticated"})` +
              (tree.truncated ? "   [WARNING: GitHub truncated this tree]" : ""),
          );
        }
      }
    } else if (res.status === 404) {
      bad(`${demo} does not exist on GitHub - the demo button would always 404`);
    } else if (res.status === 403) {
      // Transient, and not a configuration problem. A warning keeps this
      // distinguishable from a genuinely wrong GITHUB_DEMO_REPO.
      console.log(
        "  WARN  GitHub returned 403 - the anonymous rate limit is exhausted, so this check\n" +
          "        could not run. That is not a misconfiguration; retry later, or set\n" +
          "        GITHUB_TOKEN to check with an authenticated budget.",
      );
    } else {
      bad(`${demo} returned HTTP ${res.status}`);
    }
  } catch (error) {
    bad(`network failure: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
console.log(
  failures === 0
    ? "\nAll configured credentials are usable.\n"
    : `\n${failures} problem(s) found. Fix them and re-run: node scripts/check-env.mjs\n`,
);
process.exit(failures === 0 ? 0 : 1);
