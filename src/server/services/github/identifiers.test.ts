// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  InvalidIdentifier,
  assertBranch,
  commitPinnedUrl,
  normalizeRepoPath,
  parseOwnerRepo,
  withLineRange,
} from "./identifiers";

describe("parseOwnerRepo", () => {
  it("accepts a normal owner/repo", () => {
    expect(parseOwnerRepo("facebook/react")).toEqual({ owner: "facebook", repo: "react" });
  });

  it("accepts dots, dashes and underscores in a repository name", () => {
    expect(parseOwnerRepo("lovable-dev/vite-tanstack.config")).toEqual({
      owner: "lovable-dev",
      repo: "vite-tanstack.config",
    });
    expect(parseOwnerRepo("a-b-c/my_repo.js").repo).toBe("my_repo.js");
  });

  it.each([
    ["no slash", "justaname"],
    ["too many slashes", "a/b/c"],
    ["empty owner", "/repo"],
    ["empty repo", "owner/"],
    ["owner starting with a hyphen", "-owner/repo"],
    ["owner ending with a hyphen", "owner-/repo"],
    ["owner with consecutive hyphens", "a--b/repo"],
    ["owner with a dot", "own.er/repo"],
    ["repo with a slash-escaping attempt", "owner/..%2f..%2fetc"],
    ["repo with a space", "owner/my repo"],
    ["repo named dot", "owner/."],
    ["repo named dotdot", "owner/.."],
  ])("rejects %s", (_label, input) => {
    expect(() => parseOwnerRepo(input)).toThrow(InvalidIdentifier);
  });

  it("rejects an owner longer than GitHub's 39 character limit", () => {
    expect(() => parseOwnerRepo(`${"a".repeat(40)}/repo`)).toThrow(InvalidIdentifier);
  });

  it("rejects a repository longer than GitHub's 100 character limit", () => {
    expect(() => parseOwnerRepo(`owner/${"a".repeat(101)}`)).toThrow(InvalidIdentifier);
  });
});

describe("assertBranch", () => {
  it.each(["main", "develop", "feat/rag-v2", "release-1.2.3", "v2"])(
    "accepts the real branch name %s",
    (branch) => {
      expect(assertBranch(branch)).toBe(branch);
    },
  );

  it.each([
    ["traversal", "../other"],
    ["embedded traversal", "feat/../../etc"],
    ["leading slash", "/main"],
    ["trailing slash", "main/"],
    ["reflog syntax", "main@{1}"],
    ["tilde", "main~1"],
    ["caret", "main^"],
    ["colon", "main:release"],
    ["question mark", "main?"],
    ["asterisk", "ma*in"],
    ["open bracket", "ma[in"],
    ["backslash", "ma\\in"],
    ["space", "ma in"],
    ["tab", "ma\tin"],
    ["single dot", "."],
    ["double dot", ".."],
    ["lock suffix", "main.lock"],
    ["empty", ""],
  ])("rejects %s", (_label, branch) => {
    expect(() => assertBranch(branch)).toThrow(InvalidIdentifier);
  });

  it("rejects a control character", () => {
    expect(() => assertBranch(`main${String.fromCharCode(0)}`)).toThrow(InvalidIdentifier);
    expect(() => assertBranch(`main${String.fromCharCode(10)}`)).toThrow(InvalidIdentifier);
  });

  it("rejects an over-long branch name", () => {
    expect(() => assertBranch("a".repeat(256))).toThrow(InvalidIdentifier);
  });
});

describe("normalizeRepoPath", () => {
  it("keeps a normal path", () => {
    expect(normalizeRepoPath("app/api/v1/auth.py")).toBe("app/api/v1/auth.py");
  });

  it("collapses redundant separators and ./ segments", () => {
    expect(normalizeRepoPath("./app//api/./auth.py")).toBe("app/api/auth.py");
  });

  it("keeps a dotfile, which is legitimate in a repository", () => {
    expect(normalizeRepoPath(".github/workflows/ci.yml")).toBe(".github/workflows/ci.yml");
    expect(normalizeRepoPath(".env.example")).toBe(".env.example");
  });

  it.each([
    ["parent traversal", "../.env"],
    ["embedded traversal", "app/../../.env"],
    ["deep traversal", "a/b/c/../../../../etc/passwd"],
    ["absolute path", "/etc/passwd"],
    ["windows drive", "C:\\Windows\\System32"],
    ["backslash separator", "app\\auth.py"],
    ["encoded slash", "app%2f..%2f.env"],
    ["encoded backslash", "app%5c.env"],
    ["encoded NUL", "app%00.py"],
    ["empty", ""],
    ["only separators", "///"],
    ["only dots", "././."],
  ])("rejects %s", (_label, input) => {
    expect(() => normalizeRepoPath(input)).toThrow(InvalidIdentifier);
  });

  it("rejects an embedded NUL byte", () => {
    expect(() => normalizeRepoPath(`app/${String.fromCharCode(0)}secret`)).toThrow(
      InvalidIdentifier,
    );
  });

  it("rejects an over-long path", () => {
    expect(() => normalizeRepoPath("a".repeat(1025))).toThrow(InvalidIdentifier);
  });
});

describe("commitPinnedUrl", () => {
  it("builds a commit-pinned URL", () => {
    expect(commitPinnedUrl("prince", "app", "abc123", "app/auth.py")).toBe(
      "https://github.com/prince/app/blob/abc123/app/auth.py",
    );
  });

  it("URL-encodes each path segment but keeps the slashes", () => {
    const url = commitPinnedUrl("a", "b", "sha", "src/my file & more.py");
    expect(url).toBe("https://github.com/a/b/blob/sha/src/my%20file%20%26%20more.py");
  });

  it("refuses to build a URL for a traversing path", () => {
    expect(() => commitPinnedUrl("a", "b", "sha", "../../etc/passwd")).toThrow(InvalidIdentifier);
  });

  it("appends an inclusive line range", () => {
    const base = commitPinnedUrl("a", "b", "sha", "f.py");
    expect(withLineRange(base, 12, 24)).toBe(`${base}#L12-L24`);
  });
});
