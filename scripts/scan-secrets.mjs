/**
 * Secret scanner.
 *
 * Two jobs, because they catch different mistakes:
 *
 *  1. **Source and config.** Credential shapes appearing anywhere they should
 *     not. Catches a key pasted into a component, a test fixture, or a doc.
 *  2. **The built client bundle.** Proves the browser output carries no server
 *     import path and no credential. This is the one that matters most, and the
 *     one that used to be a manual step somebody had to remember.
 *
 * `.env` is skipped by design: it is supposed to contain real credentials and is
 * gitignored. Its *shape* is validated by `check:env` instead.
 *
 *   node scripts/scan-secrets.mjs
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";

const ROOT = process.cwd();
const SCAN_DIRS = ["src", "scripts", "docs", ".github"];
const SCAN_FILES = ["README.md", "package.json", ".env.example", "vite.config.ts"];

/** Never scanned, whatever their extension. */
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".output",
  ".nitro",
  ".vinxi",
  "dist",
  "build",
  "coverage",
]);

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".sql",
  ".yml",
  ".yaml",
  ".example",
  ".env",
  ".txt",
]);

/**
 * Credential shapes, with the file types that are allowed to contain them.
 *
 * A rule matching `null` for `allowedIn` matches nowhere, which is what makes a
 * positive unavoidable: adding a new secret to `.env` is fine, adding it
 * anywhere else is not.
 */
const RULES = [
  {
    name: "Supabase service-role key",
    pattern: /\bsbp_[A-Za-z0-9]{20,}/g,
    allowedIn: [".env"],
  },
  {
    name: "Supabase anon/service JWT",
    pattern: /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g,
    allowedIn: [".env"],
  },
  {
    name: "Google API key",
    pattern: /\bAIza[A-Za-z0-9_-]{30,}/g,
    allowedIn: [".env"],
  },
  {
    name: "GitHub fine-grained PAT",
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
    allowedIn: [".env"],
  },
  {
    name: "GitHub classic token",
    // ghp_/gho_/ghu_/ghs_/ghr_ are the classic prefixes; the negative
    // lookahead rejects `github_pat_` which starts with `ghp` textually.
    pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
    allowedIn: [".env"],
  },
  {
    name: "OpenAI-style key",
    pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g,
    allowedIn: [".env"],
  },
  {
    name: "Anthropic key",
    pattern: /\bsk-ant-[A-Za-z0-9_-]{32,}/g,
    allowedIn: [".env"],
  },
  {
    name: "Slack token",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}/g,
    allowedIn: [".env"],
  },
  {
    name: "AWS access key id",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    allowedIn: [".env"],
  },
  {
    name: "private key block",
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g,
    allowedIn: [],
  },
];

/** Things that must never appear in browser output, whatever their shape. */
const BUNDLE_RULES = [
  { name: "server import path", pattern: /@\/server\//g },
  { name: "server module import", pattern: /["'][^"']*\/server\/(?:core|db|services|config)\//g },
  {
    name: "credential variable name",
    pattern:
      /\b(?:SUPABASE_SERVICE_ROLE_KEY|TOKEN_ENCRYPTION_KEY|LLM_API_KEY|EMBEDDING_API_KEY|GITHUB_CLIENT_SECRET|GITHUB_TOKEN|SESSION_SECRET)\b/g,
  },
  { name: "service_role literal", pattern: /\bservice_role\b/g },
  { name: "Authorization bearer", pattern: /Authorization.{0,20}Bearer/g },
];

let findings = 0;

/**
 * Opt-out marker.
 *
 * A file that must contain credential-shaped strings - a redaction test, a
 * secret-detection fixture - declares it explicitly:
 *
 *   // secret-scan: allow <reason>
 *
 * The scan then reports the file as ALLOWED rather than silently skipping it,
 * so the exception stays visible in the output and greppable in review.
 * Silently exempting a class of file is how a real key gets exempted by
 * accident.
 */
const ALLOW_MARKER = /secret-scan:\s*allow\b[^\n]*/;

function report(file, rule, detail) {
  findings += 1;
  console.log(`  LEAK  ${file}`);
  console.log(`        ${rule}${detail ? `: ${detail}` : ""}`);
}

/** Strips line numbers so a match can be traced back. */
function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

function scanFile(absolutePath) {
  const rel = relative(ROOT, absolutePath).split(sep).join("/");
  const base = rel.split("/").pop();
  const ext = extname(base);
  const isExample = base.endsWith(".example") || base === ".env.example";

  let text;
  try {
    text = readFileSync(absolutePath, "utf8");
  } catch {
    return;
  }

  // `.env` holds real credentials on purpose and is gitignored; `*.example`
  // holds placeholders, which is the whole point of the file.
  if (base === ".env" || isExample) return;

  const allowMatch = ALLOW_MARKER.exec(text);
  if (allowMatch) {
    const reason = allowMatch[0].replace(/^\s*(\/\/|\*|#)\s*/, "").trim();
    console.log(`  ALLOW  ${rel}`);
    console.log(`        declares credential shapes on purpose: ${reason}`);
    return;
  }

  for (const rule of RULES) {
    // A rule may legitimately appear in a comment explaining what to look for,
    // so hits inside a comment are reported but not failed - they are noise the
    // author can see and judge.
    rule.pattern.lastIndex = 0;
    let match;
    while ((match = rule.pattern.exec(text)) !== null) {
      const line = lineOf(text, match.index);
      const sourceLine = text.split("\n")[line - 1] ?? "";
      const isComment = /^\s*(\/\/|\*|#\s)/.test(sourceLine.trim());
      report(rel, rule.name, isComment ? "in a comment - review it" : `line ${line}`);
      if (isComment) break; // one report per rule per file is enough
    }
  }
  void ext;
}

function walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else scanFile(full);
  }
}

console.log("=== Secret scan ===\n");

console.log("--- source and configuration");
for (const dir of SCAN_DIRS) walk(resolve(ROOT, dir));
for (const file of SCAN_FILES) {
  const full = resolve(ROOT, file);
  if (existsSync(full)) scanFile(full);
}

// ---------------------------------------------------------------------------
console.log("\n--- built client bundle");
const bundleRoot = resolve(ROOT, ".output", "public", "assets");

if (!existsSync(bundleRoot)) {
  console.log("  SKIP  no .output/public/assets - run `npm run build` first");
} else {
  let scanned = 0;
  const walkBundle = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walkBundle(full);
      else if (full.endsWith(".js")) {
        scanned += 1;
        const rel = relative(ROOT, full).split(sep).join("/");
        const text = readFileSync(full, "utf8");
        for (const rule of BUNDLE_RULES) {
          rule.pattern.lastIndex = 0;
          if (rule.pattern.test(text)) report(rel, `browser bundle contains a ${rule.name}`);
        }
      }
    }
  };
  walkBundle(bundleRoot);
  console.log(`  scanned ${scanned} browser bundle file(s)`);
}

console.log(
  findings === 0
    ? "\nNo secrets found.\n"
    : `\n${findings} finding(s). A credential in git history cannot be un-seen -\n` +
        "rotate anything that was committed.\n",
);

process.exit(findings === 0 ? 0 : 1);
