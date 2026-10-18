/**
 * Validation of GitHub identifiers and in-repository paths.
 *
 * Every identifier that crosses the network boundary is validated here, before
 * it reaches a URL or a database query. Two classes of bug are being prevented:
 *
 *  - **SSRF / arbitrary fetch.** No caller-supplied URL is ever fetched. The
 *    only thing that varies is an owner/repo/branch triple that must match
 *    GitHub's own naming rules, and it is always joined onto a fixed
 *    `api.github.com` base.
 *  - **Path traversal.** Repository paths are used to look up indexed files. A
 *    path such as `../../.env` must never resolve to something outside the
 *    repository root.
 */

import { AppError } from "../../core/errors";

/** GitHub logins: alphanumeric and single hyphens, 39 characters max. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** GitHub repository names: alphanumeric plus `-`, `_`, `.`, 100 max. */
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/** Characters GitHub forbids in a ref name, plus whitespace. */
const FORBIDDEN_IN_BRANCH = ["~", "^", ":", "?", "*", "[", "\\", " ", "\t"];

const NUL = String.fromCharCode(0);

/** True for C0 controls, DEL, and C1 controls. */
function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127 || (code >= 128 && code <= 159)) return true;
  }
  return false;
}

function isValidBranch(branch: string): boolean {
  if (branch.length === 0 || branch.length > 255) return false;
  if (branch === "." || branch === "..") return false;
  if (FORBIDDEN_IN_BRANCH.some((char) => branch.includes(char))) return false;
  if (hasControlCharacter(branch)) return false;
  if (branch.startsWith("/") || branch.endsWith("/")) return false;
  if (branch.includes("@{")) return false;
  // Two consecutive dots would be the `..` traversal, and the `name..other`
  // reflog syntax. Neither is a real branch.
  if (branch.includes("..")) return false;
  if (branch.endsWith(".lock")) return false;
  return true;
}

/**
 * A caller-supplied identifier failed validation.
 *
 * This extends `AppError` so it travels through the normal error boundary and
 * surfaces as a 400. A plain `Error` here would be caught by the generic
 * handler and reported as a 500, which is wrong: a bad identifier is the
 * caller's mistake, not a server fault, and a 500 would suggest the endpoint
 * is broken.
 */
export class InvalidIdentifier extends AppError {
  constructor(kind: string) {
    super("BAD_REQUEST", {
      message: `Invalid GitHub ${kind}.`,
      logReason: `invalid identifier: ${kind}`,
    });
    this.name = "InvalidIdentifier";
  }
}

export interface OwnerRepo {
  owner: string;
  repo: string;
}

/** Parses and validates `owner/repo`. */
export function parseOwnerRepo(fullName: string): OwnerRepo {
  const parts = fullName.split("/");
  if (parts.length !== 2) throw new InvalidIdentifier("repository name (expected owner/repo)");

  const owner = parts[0] as string;
  const repo = parts[1] as string;

  if (!OWNER_PATTERN.test(owner)) throw new InvalidIdentifier("owner");
  if (!REPO_PATTERN.test(repo)) throw new InvalidIdentifier("repository name");
  if (repo === "." || repo === "..") throw new InvalidIdentifier("repository name");

  return { owner, repo };
}

export function assertOwner(owner: string): string {
  if (!OWNER_PATTERN.test(owner)) throw new InvalidIdentifier("owner");
  return owner;
}

export function assertRepo(repo: string): string {
  if (!REPO_PATTERN.test(repo) || repo === "." || repo === "..") {
    throw new InvalidIdentifier("repository name");
  }
  return repo;
}

export function assertBranch(branch: string): string {
  if (!isValidBranch(branch)) throw new InvalidIdentifier("branch");
  return branch;
}

/**
 * Normalises a repository-relative file path.
 *
 * Rejects absolute paths, drive letters, URL encoding, NUL bytes and any `..`
 * segment, so a lookup can never escape the repository root. Returns the path
 * with forward slashes and no `./` segments.
 */
export function normalizeRepoPath(input: string): string {
  if (typeof input !== "string" || input.length === 0 || input.length > 1024) {
    throw new InvalidIdentifier("path");
  }
  if (input.includes(NUL)) throw new InvalidIdentifier("path");
  if (hasControlCharacter(input)) throw new InvalidIdentifier("path");
  if (input.includes("\\")) throw new InvalidIdentifier("path");
  if (input.startsWith("/")) throw new InvalidIdentifier("path");
  // A leading drive letter or scheme would be a path, not a repository path.
  if (/^[A-Za-z]:/.test(input)) throw new InvalidIdentifier("path");
  if (/%2f|%5c|%00/i.test(input)) throw new InvalidIdentifier("path");

  const segments = input.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.length === 0) throw new InvalidIdentifier("path");
  if (segments.some((segment) => segment === "..")) throw new InvalidIdentifier("path");

  return segments.join("/");
}

/** The `<owner>/<repo>/blob/<sha>/<path>` form, used for commit-pinned links. */
export function commitPinnedUrl(
  owner: string,
  repo: string,
  commitSha: string,
  path: string,
): string {
  const encodedPath = normalizeRepoPath(path).split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodeURIComponent(commitSha)}/${encodedPath}`;
}

export function withLineRange(url: string, startLine: number, endLine: number): string {
  return `${url}#L${startLine}-L${endLine}`;
}
