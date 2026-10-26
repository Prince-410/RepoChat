// @vitest-environment node
/**
 * Incremental indexing decisions.
 *
 * A sync must reuse a file only when the stored content hash is exactly the git
 * blob SHA the tree names. Reusing too eagerly serves stale code under a new
 * commit; reusing too cautiously is merely slow. These tests pin the former.
 */

import { describe, expect, it } from "vitest";

import { countSourceLines, selectIncrementalWork } from "./indexer";

const file = (path: string, sha: string) => ({ path, entry: { sha } });

describe("countSourceLines", () => {
  it("does not count the empty element after a trailing newline", () => {
    expect(countSourceLines("one\ntwo\nthree\n")).toBe(3);
    expect(countSourceLines("one\ntwo\nthree")).toBe(3);
  });

  it("normalises CRLF before counting", () => {
    expect(countSourceLines("one\r\ntwo\r\n")).toBe(2);
  });

  it("counts an empty file as zero lines", () => {
    expect(countSourceLines("")).toBe(0);
  });
});

describe("selectIncrementalWork", () => {
  it("reuses a file whose stored hash matches the tree blob SHA", () => {
    const selected = [file("src/app.ts", "sha-unchanged")];
    const existing = new Map([["src/app.ts", { id: "file-1", contentHash: "sha-unchanged" }]]);

    const result = selectIncrementalWork(selected, existing, false);

    expect(result.toProcess).toEqual([]);
    expect(result.reused).toEqual([{ item: selected[0], fileId: "file-1" }]);
  });

  it("re-processes a file whose content hash differs", () => {
    const selected = [file("src/app.ts", "sha-new")];
    const existing = new Map([["src/app.ts", { id: "file-1", contentHash: "sha-old" }]]);

    const result = selectIncrementalWork(selected, existing, false);

    expect(result.toProcess).toEqual(selected);
    expect(result.reused).toEqual([]);
  });

  it("processes a file that was never indexed", () => {
    const selected = [file("src/new.ts", "sha")];
    const result = selectIncrementalWork(selected, new Map(), false);

    expect(result.toProcess).toEqual(selected);
    expect(result.reused).toEqual([]);
  });

  it("matches on the exact path, not just a hash", () => {
    const selected = [file("src/moved.ts", "sha-same")];
    const existing = new Map([["src/old.ts", { id: "file-1", contentHash: "sha-same" }]]);

    const result = selectIncrementalWork(selected, existing, false);

    expect(result.toProcess).toEqual(selected);
    expect(result.reused).toEqual([]);
  });

  it("never reuses anything during a full rebuild", () => {
    const selected = [file("src/app.ts", "sha-unchanged")];
    const existing = new Map([["src/app.ts", { id: "file-1", contentHash: "sha-unchanged" }]]);

    const result = selectIncrementalWork(selected, existing, true);

    expect(result.toProcess).toEqual(selected);
    expect(result.reused).toEqual([]);
  });

  it("splits a mixed tree without dropping either side", () => {
    const selected = [
      file("src/unchanged.ts", "sha-1"),
      file("src/changed.ts", "sha-2"),
      file("src/new.ts", "sha-3"),
    ];
    const existing = new Map([
      ["src/unchanged.ts", { id: "file-1", contentHash: "sha-1" }],
      ["src/changed.ts", { id: "file-2", contentHash: "sha-old" }],
    ]);

    const result = selectIncrementalWork(selected, existing, false);

    expect(result.reused.map((entry) => entry.item.path)).toEqual(["src/unchanged.ts"]);
    expect(result.toProcess.map((entry) => entry.path)).toEqual(["src/changed.ts", "src/new.ts"]);
  });
});
