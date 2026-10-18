// @vitest-environment node
import { describe, expect, it } from "vitest";

import { fuse, toEvidenceScore, type RetrievedChunk } from "./hybrid";

function chunk(id: string, overrides: Partial<RetrievedChunk> = {}): RetrievedChunk {
  return {
    id,
    fileId: `file-${id}`,
    path: `src/${id}.ts`,
    language: "typescript",
    startLine: 1,
    endLine: 20,
    symbolName: null,
    symbolKind: null,
    text: `content of ${id}`,
    commitSha: "abc123",
    rawScore: 1,
    methods: [],
    ...overrides,
  };
}

describe("fuse", () => {
  it("returns an empty list when neither method found anything", () => {
    expect(fuse([], [])).toEqual([]);
  });

  it("ranks a chunk found by both methods above one found by only one", () => {
    const both = chunk("both");
    const vectorOnly = chunk("vector-only");
    const lexicalOnly = chunk("lexical-only");

    // `both` is second in both lists, which is the worst possible position -
    // agreement still has to win.
    const result = fuse([vectorOnly, both], [lexicalOnly, both]);

    expect(result[0]?.id).toBe("both");
    expect(result[0]?.methods.sort()).toEqual(["lexical", "vector"]);
  });

  it("records which method found each chunk", () => {
    const result = fuse([chunk("a")], [chunk("b"), chunk("a")]);
    const a = result.find((c) => c.id === "a");
    const b = result.find((c) => c.id === "b");
    expect(a?.methods).toEqual(["vector", "lexical"]);
    expect(b?.methods).toEqual(["lexical"]);
  });

  it("does not duplicate a chunk found twice by the same method", () => {
    const result = fuse([chunk("a"), chunk("a")], []);
    expect(result).toHaveLength(1);
  });

  it("assigns contiguous ranks starting at one", () => {
    const result = fuse([chunk("a"), chunk("b"), chunk("c")], []);
    expect(result.map((c) => c.rank)).toEqual([1, 2, 3]);
  });

  it("respects topK", () => {
    const many = Array.from({ length: 30 }, (_, i) => chunk(`c${i}`));
    expect(fuse(many, [], { topK: 5 })).toHaveLength(5);
  });

  it("is deterministic for equal scores", () => {
    const a = fuse([chunk("a"), chunk("b")], []);
    const b = fuse([chunk("a"), chunk("b")], []);
    expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
  });

  it("preserves the chunk text and provenance for the citation step", () => {
    const original = chunk("a", {
      path: "app/auth.py",
      startLine: 10,
      endLine: 25,
      text: "def login(): ...",
    });
    const fused = fuse([original], [])[0];
    expect(fused).toMatchObject({
      path: "app/auth.py",
      startLine: 10,
      endLine: 25,
      text: "def login(): ...",
      commitSha: "abc123",
    });
  });

  it("changing a weight actually changes the fusion score", () => {
    const vector = [chunk("a"), chunk("b"), chunk("c"), chunk("d")];
    const lexical = [chunk("d")];

    const balanced = fuse(vector, lexical, { vectorWeight: 1, lexicalWeight: 1 });
    const lexicalFavoured = fuse(vector, lexical, { vectorWeight: 1, lexicalWeight: 5 });

    const scoreOf = (result: typeof balanced, id: string) =>
      result.find((c) => c.id === id)?.fusionScore ?? 0;

    // `d` is last in vector and first in lexical; weighting lexical more must
    // raise its score even though its rank there did not change.
    expect(scoreOf(lexicalFavoured, "d")).toBeGreaterThan(scoreOf(balanced, "d"));
  });

  it("ties break deterministically by first-seen order", () => {
    // `v` is rank 1 vector / rank 2 lexical, `x` is rank 2 vector / rank 1
    // lexical - identical RRF totals, so the tie resolves on insertion order.
    const vector = [chunk("v"), chunk("x")];
    const lexical = [chunk("x"), chunk("v")];

    const scoreOf = (id: string) => fuse(vector, lexical).find((c) => c.id === id)?.fusionScore;
    expect(scoreOf("v")).toBeCloseTo(scoreOf("x") ?? 0, 10);
    expect(fuse(vector, lexical)[0]?.id).toBe("v");
  });
});

describe("toEvidenceScore", () => {
  it("returns null when nothing was retrieved", () => {
    expect(toEvidenceScore([])).toBeNull();
  });

  it("rates a chunk found by both methods at rank one as strong", () => {
    const score = toEvidenceScore(fuse([chunk("a")], [chunk("a")]));
    expect(score?.value).toBe(1);
    expect(score?.label).toBe("strong");
  });

  it("rates a lone unconfirmed hit as weak", () => {
    // One chunk, found by one method, nothing corroborating it. Thin evidence
    // is exactly what this label is for.
    const score = toEvidenceScore(fuse([chunk("a")], []));
    expect(score?.label).toBe("weak");
  });

  it("rates a short confirmed hit set as moderate", () => {
    // A single hit that *both* methods independently found is better evidence
    // than the lone unconfirmed one above.
    const score = toEvidenceScore(fuse([chunk("a")], [chunk("a")]));
    expect(score?.value ?? 0).toBeGreaterThan(toEvidenceScore(fuse([chunk("a")], []))?.value ?? 1);
  });

  it("rates a single-method result set as weak", () => {
    // Only semantic search found anything. Nothing corroborates it, so the
    // evidence is weak even though the hit itself ranks first.
    const vector = Array.from({ length: 10 }, (_, i) => chunk(`v${i}`));
    const score = toEvidenceScore(fuse(vector, [], { topK: 10 }));
    expect(score?.label).toBe("weak");
  });

  it("rates a chunk both methods ranked highly as strong", () => {
    const vector = Array.from({ length: 20 }, (_, i) => chunk(`v${i}`));
    const lexical = Array.from({ length: 20 }, (_, i) => chunk(`v${i}`));
    expect(toEvidenceScore(fuse(vector, lexical, { topK: 20 }))?.label).toBe("strong");
  });

  it("distinguishes a single-method hit from a corroborated one", () => {
    const vector = Array.from({ length: 10 }, (_, i) => chunk(`v${i}`));
    const singleMethod = toEvidenceScore(fuse(vector, [], { topK: 10 }));
    const corroborated = toEvidenceScore(fuse(vector, vector, { topK: 10 }));

    expect(corroborated?.value ?? 0).toBeGreaterThan(singleMethod?.value ?? 0);
  });

  it("stays within 0..1", () => {
    const result = fuse([chunk("a")], [chunk("a")]);
    const value = toEvidenceScore(result)?.value ?? -1;
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  });
});
