/**
 * Runs one ad-hoc SQL statement against the project and prints the result.
 * Used to diagnose migration failures without hand-running SQL in the dashboard.
 *
 *   node scripts/sql.mjs "select version()"
 *
 * Requires SUPABASE_ACCESS_TOKEN in .env or the shell.
 */

import { readFileSync } from "node:fs";

const env = {};
try {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = /^([A-Z_0-9]+)=(.*)$/.exec(line.trim());
    if (m) env[m[1]] = m[2].trim();
  }
} catch {}

const token = process.env.SUPABASE_ACCESS_TOKEN ?? env.SUPABASE_ACCESS_TOKEN;
const projectRef = (env.SUPABASE_URL ?? "").replace(/^https?:\/\//, "").split(".")[0];
const sql = process.argv.slice(2).join(" ");

if (!token || !projectRef) {
  console.error("Set SUPABASE_ACCESS_TOKEN (in .env or the shell) first.");
  process.exit(1);
}

const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ query: sql }),
});

const text = await res.text();
console.log(`HTTP ${res.status}`);
try {
  console.log(JSON.stringify(JSON.parse(text), null, 2));
} catch {
  console.log(text);
}
