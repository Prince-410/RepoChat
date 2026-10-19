// @vitest-environment node
import { describe, expect, it } from "vitest";

import { AppError } from "../core/errors";
import type { ContextBlock } from "../retrieval/context";
import {
  extractJson,
  insufficientEvidenceMessage,
  parseModelAnswer,
  verifyAnswer,
} from "./citation";

function block(id: number, overrides: Partial<ContextBlock> = {}): ContextBlock {
  return {
    id,
    chunkId: `chunk-${id}`,
    path: `src/file${id}.ts`,
    startLine: id * 10,
    endLine: id * 10 + 9,
    language: "typescript",
    symbolName: null,
    commitSha: "abc123",
    text: `body of block ${id}`,
    score: 0.01,
    methods: ["vector"],
    ...overrides,
  };
}

describe("extractJson", () => {
  it("parses a bare JSON object", () => {
    expect(extractJson('{"a":1}')).toBe('{"a":1}');
  });

  it("unwraps a json code fence", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("unwraps an untagged fence", () => {
    expect(extractJson('```\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("recovers an object wrapped in prose", () => {
    expect(extractJson('Here is the answer:\n{"a":1}\nHope that helps!')).toBe('{"a":1}');
  });

  /**
   * The bug this pins.
   *
   * The system prompt asks the model to show code snippets, so a perfectly
   * good answer routinely contains triple backticks *inside a JSON string
   * value*. Fence-stripping before parsing matched those, returned the
   * fragment between them - which has no braces - and threw away a correct
   * answer. Observed live against gemini-3.1-flash-lite.
   */
  it("survives a code fence inside a JSON string value", () => {
    const response = JSON.stringify({
      answer:
        "The `sign` method appends a signature:\n\n" +
        "```python\ndef sign(key, value):\n    return hmac(key, value)\n```\n\n" +
        "It is called by the serializer.",
      citations: [{ source_id: "S1", description: "the signer" }],
    });

    expect(extractJson(response)).toBe(response);
    expect(JSON.parse(extractJson(response)).answer).toContain("hmac");
  });

  it("survives several fences inside one answer", () => {
    const response = JSON.stringify({
      answer: "```js\na()\n```\nthen\n```py\nb()\n```",
    });
    expect(extractJson(response)).toBe(response);
  });

  it("still prefers a real fenced object over an inner fence", () => {
    // The outermost block is the answer; the inner one is a quoted snippet.
    const response = '```json\n{"answer":"see below","citations":[]}\n```';
    expect(JSON.parse(extractJson(response)).answer).toBe("see below");
  });

  it("prefers the fenced object when both it and a prose object are present", () => {
    const response = '{"answer":"prose version"}\n```json\n{"answer":"fenced version"}\n```';
    // The whole string is not valid JSON, so the fenced block is tried next.
    expect(JSON.parse(extractJson(response)).answer).toBe("fenced version");
  });

  it("throws when there is no object", () => {
    expect(() => extractJson("no json here")).toThrow(AppError);
  });

  it("throws on a response that is only a fence", () => {
    expect(() => extractJson("```\njust some text\n```")).toThrow(AppError);
  });
});

/** Most tests do not care about repository coordinates. */
function verifyAnswerWithRepo(model: Parameters<typeof verifyAnswer>[0], blocks: ContextBlock[]) {
  return verifyAnswer(model, blocks, { owner: "octo", repo: "hello" });
}

describe("parseModelAnswer", () => {
  it("accepts a complete response", () => {
    const answer = parseModelAnswer(
      JSON.stringify({
        answer: "Auth uses JWT.",
        citations: [{ source_id: "S1", description: "login" }],
        related_files: ["src/file1.ts"],
        follow_up_questions: ["Where is it validated?"],
        insufficient_evidence: false,
      }),
    );
    expect(answer.answer).toBe("Auth uses JWT.");
    expect(answer.citations).toHaveLength(1);
  });

  it("fills in optional fields the model omitted", () => {
    const answer = parseModelAnswer('{"answer":"x"}');
    expect(answer.citations).toEqual([]);
    expect(answer.related_files).toEqual([]);
    expect(answer.insufficient_evidence).toBe(false);
  });

  it("throws on malformed JSON without echoing the body", () => {
    const error = (() => {
      try {
        parseModelAnswer("not json at all");
        return undefined;
      } catch (caught) {
        return caught as AppError;
      }
    })();

    expect(error).toBeInstanceOf(AppError);
    expect(error?.message).not.toContain("not json at all");
  });

  it("rejects a response with no answer", () => {
    expect(() => parseModelAnswer('{"answer":""}')).toThrow(AppError);
  });
});

describe("verifyAnswer", () => {
  const blocks = [block(1), block(2)];

  it("keeps a citation that references a real block", () => {
    const result = verifyAnswerWithRepo(
      {
        answer: "text",
        citations: [{ source_id: "S1", description: "the login handler" }],
        related_files: [],
        follow_up_questions: [],
        insufficient_evidence: false,
      },
      blocks,
    );

    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({
      path: "src/file1.ts",
      start_line: 10,
      end_line: 19,
      commit_sha: "abc123",
      snippet: "body of block 1",
      description: "the login handler",
    });
  });

  it("discards a citation for a block that was never provided", () => {
    const result = verifyAnswerWithRepo(
      {
        answer: "text",
        citations: [{ source_id: "S99", description: "fabricated" }],
        related_files: [],
        follow_up_questions: [],
        insufficient_evidence: false,
      },
      blocks,
    );

    expect(result.citations).toHaveLength(0);
    expect(result.rejected_citations).toBe(1);
  });

  it("discards citations that hallucinate a range outside the block", () => {
    // The model cannot choose the line range at all - it is taken from the
    // retrieved block, never from the model's text.
    const result = verifyAnswerWithRepo(
      {
        answer: "text",
        citations: [{ source_id: "S1", description: "x" }],
        related_files: [],
        follow_up_questions: [],
        insufficient_evidence: false,
      },
      blocks,
    );
    expect(result.citations[0]?.start_line).toBe(10);
    expect(result.citations[0]?.end_line).toBe(19);
  });

  it("keeps the same file only once", () => {
    const shared = [block(1), block(2, { path: "src/file1.ts" })];
    const result = verifyAnswerWithRepo(
      {
        answer: "text",
        citations: [
          { source_id: "S1", description: "a" },
          { source_id: "S2", description: "b" },
        ],
        related_files: [],
        follow_up_questions: [],
        insufficient_evidence: false,
      },
      shared,
    );
    expect(result.citations).toHaveLength(1);
  });

  it("drops a related file that is not among the retrieved paths", () => {
    const result = verifyAnswerWithRepo(
      {
        answer: "text",
        citations: [],
        related_files: ["src/file1.ts", "src/never_seen.py", "../../etc/passwd"],
        follow_up_questions: [],
        insufficient_evidence: false,
      },
      blocks,
    );
    expect(result.related_files).toEqual(["src/file1.ts"]);
  });

  it("forces insufficient_evidence when nothing was retrieved", () => {
    const result = verifyAnswerWithRepo(
      {
        answer: "text",
        citations: [],
        related_files: [],
        follow_up_questions: [],
        insufficient_evidence: false,
      },
      [],
    );
    expect(result.insufficient_evidence).toBe(true);
  });

  it("respects the model's own insufficient_evidence flag", () => {
    const result = verifyAnswerWithRepo(
      {
        answer: "I don't know.",
        citations: [],
        related_files: [],
        follow_up_questions: [],
        insufficient_evidence: true,
      },
      blocks,
    );
    expect(result.insufficient_evidence).toBe(true);
  });

  it("caps follow-up questions", () => {
    const result = verifyAnswerWithRepo(
      {
        answer: "x",
        citations: [],
        related_files: [],
        follow_up_questions: Array.from({ length: 20 }, (_, i) => `q${i}`),
        insufficient_evidence: false,
      },
      blocks,
    );
    expect(result.follow_up_questions.length).toBeLessThanOrEqual(4);
  });

  it("truncates an oversized snippet", () => {
    const big = [block(1, { text: "y".repeat(10_000) })];
    const result = verifyAnswerWithRepo(
      {
        answer: "x",
        citations: [{ source_id: "S1", description: "d" }],
        related_files: [],
        follow_up_questions: [],
        insufficient_evidence: false,
      },
      big,
    );
    expect(result.citations[0]?.snippet.length).toBeLessThanOrEqual(1200);
  });
});

describe("insufficientEvidenceMessage", () => {
  it("says the repository is not indexed when it is not", () => {
    const message = insufficientEvidenceMessage("q", { hasIndex: false, blockCount: 0 });
    expect(message).toMatch(/hasn't finished indexing/i);
  });

  it("suggests narrowing the question when nothing matched", () => {
    const message = insufficientEvidenceMessage("q", { hasIndex: true, blockCount: 0 });
    expect(message).toMatch(/couldn't find anything/i);
    expect(message).toMatch(/naming a file or function name/i);
  });

  it("is honest rather than speculative when some code was found", () => {
    const message = insufficientEvidenceMessage("q", { hasIndex: true, blockCount: 3 });
    expect(message).toMatch(/doesn't cover this/i);
    expect(message).toContain("3");
  });

  it("never fabricates code details", () => {
    // The word "function" appears in the advice ("naming a file or function"),
    // so look for actual code shapes rather than bare keywords.
    for (const count of [0, 1, 5]) {
      const message = insufficientEvidenceMessage("q", { hasIndex: true, blockCount: count });
      expect(message).not.toMatch(/\(\)/); // no call shown
      expect(message).not.toMatch(/\n\s*(def|class|import|function|const)\s/m); // no code block
      expect(message).not.toMatch(/```/);
    }
  });
});
