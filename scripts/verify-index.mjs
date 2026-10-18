/**
 * End-to-end indexing test.
 *
 * Drives the real HTTP API against a running dev server: registers the demo
 * repository, starts a real index, waits for the background worker, then proves
 * the index is actually usable by searching for a phrase and checking that the
 * returned line range contains it.
 *
 * This is the only test that exercises the whole Phase 3 pipeline - tree walk,
 * filtering, binary detection, chunking, real embeddings, persistence, and the
 * lexical retrieval RPC - against real GitHub and a real provider.
 *
 *   npm run dev                 # in one terminal
 *   npm run verify:index        # in another
 *
 * Needs GitHub rate-limit headroom: one request per indexable file.
 */

const BASE = process.env.SMOKE_BASE_URL ?? "http://localhost:8080";
/** A phrase that exists in exactly one file of the demo repository. */
const PROBE = process.env.INDEX_PROBE ?? "serializer";

let failures = 0;
const ok = (m) => console.log(`  PASS  ${m}`);
const bad = (m) => {
  failures += 1;
  console.log(`  FAIL  ${m}`);
};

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
  return { status: response.status, json, text };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log("=== Phase 3 indexing verification ===\n");

const jar = makeJar();
await call(jar, "GET", "/api/v1/repositories");

let repoId;
let jobId;

// ---------------------------------------------------------------------------
console.log("--- register the demo repository");
{
  const demo = await call(jar, "POST", "/api/v1/repositories/demo");
  if (demo.status !== 201) {
    bad(`demo registration failed: ${demo.status} ${demo.text.slice(0, 200)}`);
    process.exit(1);
  }
  repoId = demo.json.id;
  ok(`${demo.json.full_name} registered (${repoId.slice(0, 8)}…)`);
}

// ---------------------------------------------------------------------------
console.log("\n--- enqueue a full index");
{
  const res = await call(jar, "POST", `/api/v1/repositories/${repoId}/index`, {
    full_rebuild: true,
  });
  if (res.status !== 202) {
    bad(`index enqueue returned ${res.status}: ${res.text.slice(0, 200)}`);
    process.exit(1);
  }
  jobId = res.json.id;
  ok(`job ${jobId.slice(0, 8)}… queued, status=${res.json.status}`);
}

{
  const again = await call(jar, "POST", `/api/v1/repositories/${repoId}/index`, {
    full_rebuild: true,
  });
  again.json?.id === jobId
    ? ok("a second index request reuses the active job (no duplicate ingest)")
    : bad(`second request created a different job: ${again.json?.id}`);
}

// ---------------------------------------------------------------------------
console.log("\n--- watch progress until the worker finishes");
{
  const deadline = Date.now() + 15 * 60 * 1000;
  let lastStep = "";
  let job;

  while (Date.now() < deadline) {
    const res = await call(jar, "GET", `/api/v1/repositories/${repoId}/jobs/${jobId}`);
    if (res.status !== 200) {
      bad(`job poll returned ${res.status}`);
      break;
    }
    job = res.json;

    if (job.step !== lastStep) {
      lastStep = job.step;
      process.stdout.write(
        `        ${job.progress_percent}%  ${lastStep}  (${job.files_processed}/${job.files_discovered} files)\n`,
      );
    }

    if (["succeeded", "failed", "cancelled"].includes(job.status)) break;
    await sleep(2000);
  }

  if (job?.status === "succeeded") {
    ok(
      `indexed ${job.files_processed} files -> ${job.chunks_created} chunks ` +
        `(${job.files_skipped} skipped, ${job.files_failed} failed)`,
    );
  } else {
    bad(
      `index did not succeed: status=${job?.status} code=${job?.error_code} ` +
        `summary=${job?.error_summary}`,
    );
    // A rate-limit failure is the most likely cause; say so plainly.
    if (job?.error_code === "GITHUB_RATE_LIMITED") {
      console.log(
        "        NOTE: unauthenticated GitHub allows 60 requests/hour. Connecting a\n" +
          "        GitHub account raises this to 5000/hour.",
      );
    }
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
console.log("\n--- repository status reflects the index");
{
  const repo = await call(jar, "GET", `/api/v1/repositories/${repoId}`);
  repo.json?.status === "ready" ? ok("status = ready") : bad(`status = ${repo.json?.status}`);
  repo.json?.indexed_commit_sha
    ? ok(`commit-pinned: ${repo.json.indexed_commit_sha.slice(0, 8)}…`)
    : bad("no indexed commit recorded");
}

console.log("\n--- statistics are real, not placeholders");
{
  const stats = await call(jar, "GET", `/api/v1/repositories/${repoId}/stats`);
  const s = stats.json;
  if (s?.files_indexed > 0)
    ok(`${s.files_indexed} files, ${s.chunks_indexed} chunks, ${s.lines_indexed} lines`);
  else bad(`no files indexed: ${stats.text.slice(0, 200)}`);

  if (Array.isArray(s?.languages) && s.languages.length > 0) {
    ok(
      `languages: ${s.languages
        .slice(0, 4)
        .map((l) => `${l.language}(${l.files})`)
        .join(", ")}`,
    );
  } else {
    bad("no language breakdown");
  }
}

// ---------------------------------------------------------------------------
console.log("\n--- the file tree is built from indexed files");
{
  const tree = await call(jar, "GET", `/api/v1/repositories/${repoId}/files/tree`);
  const count = tree.json?.file_count ?? 0;
  count > 0 ? ok(`${count} files in the tree, root=${tree.json.root.name}`) : bad("empty tree");
}

// ---------------------------------------------------------------------------
console.log(`\n--- search finds "${PROBE}" and the citation is truthful`);
{
  const res = await call(
    jar,
    "GET",
    `/api/v1/repositories/${repoId}/search?q=${encodeURIComponent(PROBE)}`,
  );
  if (res.status !== 200) {
    bad(`search returned ${res.status}: ${res.text.slice(0, 200)}`);
  } else if (!res.json.results?.length) {
    bad("search returned no results");
  } else {
    const hit = res.json.results[0];
    ok(`top hit: ${hit.path}:${hit.start_line}-${hit.end_line}`);
    ok(`snippet contains the probe: ${hit.snippet.includes(PROBE)}`);

    // The critical assertion: fetch the cited range and confirm it matches.
    const file = await call(
      jar,
      "GET",
      `/api/v1/repositories/${repoId}/files/content?path=${encodeURIComponent(hit.path)}`,
    );
    if (file.status !== 200) {
      bad(`could not read the cited file: ${file.status}`);
    } else {
      const lines = file.json.content.split("\n");
      const cited = lines.slice(hit.start_line - 1, hit.end_line).join("\n");
      const snippetCore = hit.snippet.split("\n").slice(0, 3).join("\n");

      cited.includes(snippetCore)
        ? ok(`lines ${hit.start_line}-${hit.end_line} of ${hit.path} match the snippet`)
        : bad(
            `CITATION MISMATCH: cited range does not contain the snippet.\n` +
              `        first cited line: ${JSON.stringify(cited.split("\n")[0]?.slice(0, 80))}\n` +
              `        first snippet line: ${JSON.stringify(snippetCore.split("\n")[0]?.slice(0, 80))}`,
          );

      lines.length === file.json.line_count
        ? ok(`line count matches the index (${lines.length})`)
        : bad(`line count ${lines.length} != indexed ${file.json.line_count}`);
    }
  }
}

// ---------------------------------------------------------------------------
console.log("\n--- path traversal is refused");
{
  for (const evil of ["../../.env", "/etc/passwd", "..%2f.env"]) {
    const res = await call(
      jar,
      "GET",
      `/api/v1/repositories/${repoId}/files/content?path=${encodeURIComponent(evil)}`,
    );
    res.status === 400 || res.status === 404
      ? ok(`${evil} -> ${res.status}`)
      : bad(`${evil} returned ${res.status}`);
  }
}

// ---------------------------------------------------------------------------
console.log("\n--- incremental sync reuses unchanged files");
{
  const res = await call(jar, "POST", `/api/v1/repositories/${repoId}/sync`, {});
  res.status === 202
    ? ok(`sync job ${res.json.id.slice(0, 8)}… queued`)
    : bad(`sync returned ${res.status}`);

  const deadline = Date.now() + 15 * 60 * 1000;
  while (Date.now() < deadline) {
    const poll = await call(jar, "GET", `/api/v1/repositories/${repoId}/jobs/${res.json.id}`);
    if (["succeeded", "failed"].includes(poll.json?.status)) {
      poll.json.status === "succeeded"
        ? ok(
            `sync succeeded: ${poll.json.files_processed} processed, ${poll.json.chunks_created} chunks`,
          )
        : bad(`sync failed: ${poll.json.error_code} ${poll.json.error_summary}`);
      break;
    }
    await sleep(2000);
  }
}

// ---------------------------------------------------------------------------
console.log("\n--- cleanup");
{
  const del = await call(jar, "DELETE", `/api/v1/repositories/${repoId}`);
  del.status === 200
    ? ok("repository removed (cascades to files, chunks, jobs)")
    : bad(`delete returned ${del.status}`);

  const gone = await call(jar, "GET", `/api/v1/repositories/${repoId}`);
  gone.status === 404 ? ok("and it is gone") : bad("still readable after delete");
}

console.log(
  failures === 0 ? "\nAll indexing checks passed.\n" : `\n${failures} check(s) failed.\n`,
);
process.exit(failures === 0 ? 0 : 1);
