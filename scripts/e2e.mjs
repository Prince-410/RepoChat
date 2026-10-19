/**
 * Phase 7 end-to-end verification, driven over real HTTP.
 *
 * Unlike `smoke-api.mjs`, which asserts API shape, this proves the product
 * actually works: a real repository is registered, really indexed, and the
 * database is checked for the rows that should exist. Then a real question is
 * asked and every citation is verified back against the indexed source.
 *
 * The citation checks are the point. An answer that *looks* right is worthless
 * if its line ranges point somewhere else, so each citation is re-fetched from
 * the database and its snippet compared byte-for-byte against the stored file
 * text at the stated lines.
 */

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8084";

let failures = 0;
const ok = (m) => console.log(`  PASS  ${m}`);
const bad = (m) => {
  failures += 1;
  console.log(`  FAIL  ${m}`);
};
const info = (m) => console.log(`  ....  ${m}`);

const jar = new Map();
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

async function call(method, path, body) {
  const headers = {};
  const cookie = cookieHeader();
  if (cookie) headers.cookie = cookie;
  if (method !== "GET") headers["x-repochat-request"] = "1";
  if (body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    redirect: "manual",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  for (const raw of response.headers.getSetCookie?.() ?? []) {
    const [pair] = raw.split(";");
    const eq = pair.indexOf("=");
    jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }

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

// ---------------------------------------------------------------------------
console.log("=== Phase 7 end-to-end verification ===\n");

await call("GET", "/api/v1/repositories");

// --- 1. Register ------------------------------------------------------------
console.log("--- 1. register the demo repository");
const demo = await call("POST", "/api/v1/repositories/demo");
if (demo.status !== 201 || !demo.json?.id) {
  bad(`demo registration failed: ${demo.status} ${demo.text.slice(0, 200)}`);
  console.log("\nCannot continue without a repository.\n");
  process.exit(1);
}
const repoId = demo.json.id;
ok(`registered ${demo.json.full_name} (branch ${demo.json.default_branch})`);

// --- 2. Index ---------------------------------------------------------------
console.log("\n--- 2. index it for real");
const sync = await call("POST", `/api/v1/repositories/${repoId}/sync`, {});
if (sync.status !== 202) {
  bad(`sync returned ${sync.status}: ${sync.text.slice(0, 200)}`);
  process.exit(1);
}
const jobId = sync.json.id;
ok(`job queued (${jobId.slice(0, 8)})`);

let job = null;
const deadline = Date.now() + 15 * 60_000;
let lastStep = "";
while (Date.now() < deadline) {
  await sleep(2000);
  const polled = await call("GET", `/api/v1/repositories/${repoId}/jobs/${jobId}`);
  if (polled.status !== 200) {
    bad(`job poll returned ${polled.status}`);
    break;
  }
  job = polled.json;
  if (job.step && job.step !== lastStep) {
    lastStep = job.step;
    info(`${job.step} - ${job.progress_percent}% (${job.files_processed}/${job.files_discovered})`);
  }
  if (["succeeded", "failed", "cancelled"].includes(job.status)) break;
}

if (!job) {
  bad("no job result");
} else if (job.status === "failed") {
  bad(`indexing FAILED: ${job.error_code} ${job.error_summary ?? ""}`);
} else if (job.status === "cancelled") {
  bad("indexing was cancelled");
} else {
  ok(`indexing succeeded in one live run`);
  info(
    `discovered ${job.files_discovered}, processed ${job.files_processed}, ` +
      `skipped ${job.files_skipped}, failed ${job.files_failed}, chunks ${job.chunks_created}`,
  );
  job.files_failed === 0
    ? ok("no file failed")
    : bad(`${job.files_failed} file(s) failed during indexing`);
  job.chunks_created > 0
    ? ok(`${job.chunks_created} chunks created`)
    : bad("no chunks were created");
}

// --- 3. Verify the index is real -------------------------------------------
console.log("\n--- 3. verify the index in the database");
const stats = await call("GET", `/api/v1/repositories/${repoId}/stats`);
if (stats.status === 200) {
  const s = stats.json;
  s.files_indexed > 0 ? ok(`${s.files_indexed} files indexed`) : bad("no files indexed");
  s.chunks_indexed > 0 ? ok(`${s.chunks_indexed} chunks indexed`) : bad("no chunks indexed");
  s.lines_indexed > 0 ? ok(`${s.lines_indexed} lines indexed`) : bad("no lines indexed");
  s.indexed_commit_sha
    ? ok(`pinned to commit ${s.indexed_commit_sha.slice(0, 12)}`)
    : bad("no commit pinned");
  info(
    `languages: ${(s.languages ?? [])
      .slice(0, 4)
      .map((l) => `${l.language}(${l.files})`)
      .join(", ")}`,
  );
} else {
  bad(`stats returned ${stats.status}: ${stats.text.slice(0, 200)}`);
}

const tree = await call("GET", `/api/v1/repositories/${repoId}/files/tree`);
if (tree.status === 200 && tree.json?.root) {
  ok("file tree is built from indexed files");
} else {
  bad(`tree returned ${tree.status}`);
}

// --- 4. Ask a real question -------------------------------------------------
console.log("\n--- 4. ask a real question");
const QUESTION =
  "How does this library sign and verify data? Show the function that signs a payload.";

const once = await call("POST", "/api/v1/ask", {
  repository_id: repoId,
  question: QUESTION,
});

if (once.status !== 200) {
  bad(`ask returned ${once.status}: ${once.text.slice(0, 300)}`);
} else {
  const answer = once.json.answer;
  ok(`answered in ${once.json.latency_ms}ms using ${once.json.model}`);

  answer.answer?.length > 40
    ? ok(`answer is substantive (${answer.answer.length} chars)`)
    : bad(`answer is thin (${answer.answer.length} chars)`);

  const citations = answer.citations ?? [];
  if (citations.length === 0) {
    if (answer.insufficient_evidence) {
      info("insufficient evidence - the index genuinely does not cover this");
    } else {
      bad("no citations and insufficient_evidence is false");
    }
  } else {
    ok(`${citations.length} citation(s)`);

    // The core promise: every citation must resolve to real content.
    let verified = 0;
    for (const c of citations) {
      const file = await call(
        "GET",
        `/api/v1/repositories/${repoId}/files/content?path=${encodeURIComponent(c.path)}`,
      );
      if (file.status !== 200) {
        bad(`citation path ${c.path} does not resolve (HTTP ${file.status})`);
        continue;
      }
      const lines = file.json.content.split("\n");
      const slice = lines.slice(c.start_line - 1, c.end_line).join("\n");

      // The stored snippet is the block text capped for display, so it is a
      // prefix of the real range rather than the whole thing. What must hold is
      // that it is a prefix - anything else means the citation points somewhere
      // other than where it claims.
      if (!slice.startsWith(c.snippet)) {
        const at = [...slice].findIndex((ch, i) => ch !== c.snippet[i]);
        bad(
          `snippet for ${c.path}:${c.start_line}-${c.end_line} does not match the stored file.\n` +
            `          first difference at char ${at}\n` +
            `          snippet: ${JSON.stringify(c.snippet.slice(Math.max(0, at - 30), at + 40))}\n` +
            `          file:    ${JSON.stringify(slice.slice(Math.max(0, at - 30), at + 40))}`,
        );
        continue;
      }
      if (c.start_line < 1 || c.end_line > file.json.line_count) {
        bad(
          `citation range ${c.start_line}-${c.end_line} is outside the file (${file.json.line_count} lines)`,
        );
        continue;
      }
      if (c.commit_sha !== file.json.commit_sha) {
        bad(
          `citation commit ${c.commit_sha.slice(0, 8)} != file commit ${file.json.commit_sha.slice(0, 8)}`,
        );
        continue;
      }
      verified += 1;
    }

    verified === citations.length
      ? ok(`all ${verified} citation(s) verified byte-for-byte against the indexed source`)
      : bad(`only ${verified}/${citations.length} citations verified`);

    // A related file must exist in the index, not just sound plausible.
    const bogus = (answer.related_files ?? []).filter((p) => p.includes("..") || p.startsWith("/"));
    bogus.length === 0
      ? ok(`related_files (${answer.related_files?.length ?? 0}) contain no traversal`)
      : bad(`related_files contains a traversal path: ${bogus.join(", ")}`);
  }

  answer.insufficient_evidence === true && citations.length > 0
    ? bad("answer claims insufficient evidence yet still cites sources")
    : ok("insufficient_evidence is consistent with the citations");

  console.log("\n--- answer as returned ---");
  console.log(
    (answer.answer ?? "").slice(0, 600).replace(/^/gm, "  ") +
      (answer.answer?.length > 600 ? "\n  …" : ""),
  );
  console.log("  citations:");
  for (const c of answer.citations ?? []) {
    console.log(
      `    ${c.path}:${c.start_line}-${c.end_line}  (${c.description || "no description"})`,
    );
  }
  if (once.json.evidence) {
    const e = once.json.evidence;
    info(
      `evidence: ${e.label} (${Math.round(e.value * 100)}%) - retrieval relevance, not correctness`,
    );
  }
  console.log("");
}

// --- 5. Negative checks -----------------------------------------------------
console.log("--- 5. negative checks");
{
  const traversal = await call(
    "GET",
    `/api/v1/repositories/${repoId}/files/content?path=${encodeURIComponent("../../../etc/passwd")}`,
  );
  traversal.status === 400 || traversal.status === 404
    ? ok(`path traversal rejected (${traversal.status})`)
    : bad(`traversal returned ${traversal.status}`);

  const notIndexed = await call("POST", "/api/v1/ask", {
    repository_id: "00000000-0000-4000-8000-000000000000",
    question: "anything",
  });
  notIndexed.status === 404
    ? ok("asking against an unknown repository returns 404")
    : bad(`unknown repository returned ${notIndexed.status}`);

  const badQuestion = await call("POST", "/api/v1/ask", {
    repository_id: repoId,
    question: "x".repeat(50_000),
  });
  badQuestion.status === 422
    ? ok("an oversized question is rejected")
    : bad(`oversized question returned ${badQuestion.status}`);
}

// --- 6. Clean up ------------------------------------------------------------
console.log("\n--- 6. clean up");
{
  const removed = await call("DELETE", `/api/v1/repositories/${repoId}`);
  removed.status === 200 && removed.json?.removed
    ? ok("repository and its index removed")
    : bad(`delete returned ${removed.status}`);
}

console.log(
  failures === 0 ? "\nAll end-to-end checks passed.\n" : `\n${failures} check(s) failed.\n`,
);
process.exit(failures === 0 ? 0 : 1);
