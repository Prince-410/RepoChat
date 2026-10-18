// @vitest-environment node
import { describe, expect, it } from "vitest";

import { assembleContext, renderContext, type ContextBudget } from "./context";
import { fuse, type RetrievedChunk } from "./hybrid";

function chunk(id: string, overrides: Partial<RetrievedChunk> = {}): RetrievedChunk {
  return {
    id,
    fileId: `file-${id}`,
    path: "src/app.ts",
    language: "typescript",
    startLine: 1,
    endLine: 10,
    symbolName: null,
    symbolKind: null,
    text: "x".repeat(50),
    commitSha: "abc123",
    rawScore: 1,
    methods: [],
    ...overrides,
  };
}

const BUDGET: ContextBudget = { maxCharacters: 1000 };

describe("assembleContext", () => {
  it("numbers blocks from one, contiguously", () => {
    const result = assembleContext(
      fuse([chunk("a"), chunk("b", { path: "src/b.ts" })], []),
      BUDGET,
    );
    expect(result.blocks.map((b) => b.id)).toEqual([1, 2]);
  });

  it("merges overlapping chunks from the same file", () => {
    // 1-10 and 5-15 overlap, so they are one piece of evidence.
    const result = assembleContext(
      fuse(
        [
          chunk("a", { startLine: 1, endLine: 10, text: "one" }),
          chunk("b", { startLine: 5, endLine: 15, text: "two" }),
        ],
        [],
      ),
      BUDGET,
    );

    expect(result.blocks).toHaveLength(1);
    expect(result.dedupedCount).toBe(1);
    expect(result.blocks[0]).toMatchObject({ startLine: 1, endLine: 15 });
  });

  it("merges adjacent chunks", () => {
    const result = assembleContext(
      fuse(
        [chunk("a", { startLine: 1, endLine: 10 }), chunk("b", { startLine: 11, endLine: 20 })],
        [],
      ),
      BUDGET,
    );
    expect(result.blocks).toHaveLength(1);
  });

  it("does not merge non-adjacent ranges in one file", () => {
    // These are genuinely separate pieces of code; interleaving them would
    // mislabel line numbers.
    const result = assembleContext(
      fuse(
        [chunk("a", { startLine: 1, endLine: 10 }), chunk("b", { startLine: 100, endLine: 110 })],
        [],
      ),
      BUDGET,
    );
    expect(result.blocks).toHaveLength(2);
  });

  it("never merges across files", () => {
    const result = assembleContext(
      fuse(
        [
          chunk("a", { path: "src/a.ts", startLine: 1, endLine: 10 }),
          chunk("b", { path: "src/b.ts", startLine: 1, endLine: 10 }),
        ],
        [],
      ),
      BUDGET,
    );
    expect(result.blocks).toHaveLength(2);
  });

  it("respects the character budget and reports what was dropped", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      chunk(`c${i}`, { path: `src/f${i}.ts`, text: "y".repeat(100) }),
    );
    const result = assembleContext(fuse(many, []), { maxCharacters: 250 });

    expect(result.characters).toBeLessThanOrEqual(250);
    expect(result.blocks.length).toBeLessThan(20);
    expect(result.droppedCharacters).toBeGreaterThan(0);
  });

  it("keeps the highest-scoring blocks when over budget", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      chunk(`c${i}`, { path: `src/f${i}.ts`, text: "z".repeat(100) }),
    );
    const fused = fuse(many, [], { topK: 10 });
    const result = assembleContext(fused, { maxCharacters: 200 });

    // The top-ranked chunk is always kept; later ones may be dropped.
    expect(result.blocks[0]?.chunkId).toBe(fused[0]?.id);
  });

  it("carries provenance through to each block", () => {
    const result = assembleContext(
      fuse(
        [chunk("a", { path: "app/auth.py", startLine: 12, endLine: 24, language: "python" })],
        [],
      ),
      BUDGET,
    );
    expect(result.blocks[0]).toMatchObject({
      chunkId: "a",
      path: "app/auth.py",
      startLine: 12,
      endLine: 24,
      language: "python",
      commitSha: "abc123",
    });
  });

  it("returns nothing when nothing was retrieved", () => {
    const result = assembleContext([], BUDGET);
    expect(result.blocks).toEqual([]);
    expect(result.characters).toBe(0);
  });
});

describe("renderContext", () => {
  it("labels every block with its path and line range", () => {
    const { blocks } = assembleContext(
      fuse([chunk("a", { path: "app/auth.py", startLine: 12, endLine: 24 })], []),
      BUDGET,
    );
    const rendered = renderContext(blocks, "sha999");

    expect(rendered).toContain("[S1]");
    expect(rendered).toContain("app/auth.py");
    expect(rendered).toContain("lines: 12-24");
    expect(rendered).toContain("sha999");
  });

  it("fences the source text", () => {
    const { blocks } = assembleContext(fuse([chunk("a")], []), BUDGET);
    expect(renderContext(blocks, "sha")).toContain("```");
  });

  it("says so when there is nothing to show", () => {
    expect(renderContext([], "sha")).toContain("no indexed source");
  });

  it("marks the content as untrusted data", () => {
    const { blocks } = assembleContext(fuse([chunk("a")], []), BUDGET);
    expect(renderContext(blocks, "sha")).toContain("UNTRUSTED");
  });
});
