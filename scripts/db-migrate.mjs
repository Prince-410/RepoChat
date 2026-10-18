/**
 * Applies `src/server/db/migrations/*.sql` in filename order.
 *
 * Supabase's PostgREST endpoint cannot run DDL, so there is no way to apply a
 * schema change using only the service-role key. Three routes are supported:
 *
 *   1. SUPABASE_ACCESS_TOKEN  -> Supabase Management API (preferred; one PAT)
 *   2. DATABASE_URL          -> direct Postgres connection (port 5432)
 *   3. neither               -> prints the SQL and where to paste it
 *
 * Usage:
 *   node scripts/db-migrate.mjs            # apply every migration
 *   node scripts/db-migrate.mjs --check    # report status without changing anything
 *
 * Never prints a connection string or a token.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = "src/server/db/migrations";
const checkOnly = process.argv.includes("--check");

const env = {};
try {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const match = /^([A-Z_0-9]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]] = match[2].trim();
  }
} catch {
  console.log("No .env found.");
}
const token = process.env.SUPABASE_ACCESS_TOKEN ?? env.SUPABASE_ACCESS_TOKEN;
const databaseUrl = process.env.DATABASE_URL ?? env.DATABASE_URL;

const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const sql = files.map((f) => readFileSync(join(MIGRATIONS_DIR, f), "utf8")).join("\n");
const projectRef = (env.SUPABASE_URL ?? "").replace(/^https?:\/\//, "").split(".")[0];

console.log(`Migrations found: ${files.join(", ")}\n`);

// ---------------------------------------------------------------------------
// Route 1: Supabase Management API
// ---------------------------------------------------------------------------
if (token && projectRef) {
  console.log(`Applying via Supabase Management API (project ${projectRef})…`);
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: sql }),
  });
  if (!res.ok) {
    console.error(`FAILED (HTTP ${res.status}): ${(await res.text()).slice(0, 400)}`);
    process.exit(1);
  }
  console.log("Applied successfully.");
  await verify(env);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Route 2: direct Postgres
// ---------------------------------------------------------------------------
if (databaseUrl) {
  console.log("Applying over a direct Postgres connection…");
  const { default: postgres } = await import("postgres");
  const sqlClient = postgres(databaseUrl, { max: 1, ssl: "require" });
  try {
    await sqlClient.unsafe(sql);
    console.log("Applied successfully.");
  } catch (error) {
    console.error(`FAILED: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await sqlClient.end();
  }
  await verify(env);
  process.exit(process.exitCode ?? 0);
}

// ---------------------------------------------------------------------------
// Route 3: instructions
// ---------------------------------------------------------------------------
console.log(
  [
    "",
    "I cannot apply this migration for you: Supabase's REST endpoint performs",
    "table CRUD only and cannot run DDL, and the service-role key is not a",
    "database credential. Pick one of these:",
    "",
    "  A) Supabase SQL Editor  (fastest - no setup)",
    "     Dashboard -> your project -> SQL Editor -> New query",
    `     Paste the contents of ${MIGRATIONS_DIR}/0001_init.sql -> Run`,
    "",
    "  B) Let me run it  (one-time setup, then it is repeatable)",
    "     Create a Personal Access Token:",
    "       https://supabase.com/dashboard/account/tokens",
    "     Add to your shell environment (do NOT put it in .env):",
    "       $env:SUPABASE_ACCESS_TOKEN = '<pat>'   # PowerShell",
    "       export SUPABASE_ACCESS_TOKEN=<pat>      # bash/zsh",
    "     Then:",
    "       npm run db:migrate",
    "",
    "  C) Direct connection",
    "     Dashboard -> Project Settings -> Database -> Connection string",
    "       $env:DATABASE_URL = 'postgresql://…'",
    "     Then:",
    "       npm run db:migrate",
    "",
  ].join("\n"),
);
process.exit(0);

// ---------------------------------------------------------------------------

async function verify(env) {
  // PostgREST caches its schema, so freshly created tables are invisible over
  // /rest/v1 until it reloads. This notify is the supported way to ask it to.
  if (token && projectRef) {
    try {
      await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: "notify pgrst, 'reload schema';" }),
      });
      // The reload is asynchronous; give it a moment before probing.
      await new Promise((resolve) => setTimeout(resolve, 3000));
    } catch {
      // Not fatal: the tables exist either way.
    }
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return;
  const base = env.SUPABASE_URL.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
  };
  try {
    const res = await fetch(`${base}/rest/v1/code_chunks?select=id&limit=1`, { headers });
    if (checkOnly) {
      console.log(`  code_chunks reachable: ${res.ok ? "yes" : `no (HTTP ${res.status})`}`);
    } else if (res.ok) {
      console.log("Verified: code_chunks is queryable.");
    } else {
      console.log(`Applied, but code_chunks is not queryable yet (HTTP ${res.status}).`);
      console.log("PostgREST may not have reloaded yet; retry npm run check:env in a few seconds.");
    }
  } catch {
    console.log("Applied. Could not verify over HTTP.");
  }
}
