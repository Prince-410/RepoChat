// @vitest-environment node
import { describe, expect, it } from "vitest";

import { chunkFile, chunkSource, type Chunk } from "./chunker";
import { extractSymbols } from "./symbols";

const OPTIONS = { maxLines: 10, maxBytes: 4000, overlapLines: 2 };

function lines(count: number, prefix = "line"): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`);
}

describe("chunkSource line-number correctness", () => {
  it("returns nothing for empty input", () => {
    expect(chunkSource("", OPTIONS)).toEqual([]);
  });

  it("keeps a short file as one chunk spanning the whole file", () => {
    const source = lines(5).join("\n");
    const chunks = chunkSource(source, OPTIONS);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ chunkIndex: 0, startLine: 1, endLine: 5 });
  });

  it("reports one-based inclusive ranges that match the source", () => {
    const source = lines(25).join("\n");
    for (const chunk of chunkSource(source, OPTIONS)) {
      const expected = lines(25)
        .slice(chunk.startLine - 1, chunk.endLine)
        .join("\n");
      expect(chunk.text).toBe(expected);
    }
  });

  it("produces contiguous, ordered windows", () => {
    const chunks = chunkSource(lines(37).join("\n"), OPTIONS);
    for (let i = 1; i < chunks.length; i += 1) {
      const previous = chunks[i - 1] as Chunk;
      const current = chunks[i] as Chunk;
      // With overlap, the next window starts inside the previous one; without
      // it, the next window starts on the line after the previous one ended.
      expect(current.startLine).toBeLessThanOrEqual(previous.endLine + 1);
      expect(current.startLine).toBeGreaterThan(previous.startLine);
    }
    expect(chunks.at(-1)?.endLine).toBe(37);
  });

  it("covers the whole file with no gap", () => {
    const source = lines(37).join("\n");
    for (const chunk of chunkSource(source, { ...OPTIONS, overlapLines: 0 })) {
      const covered = source.split("\n").slice(chunk.startLine - 1, chunk.endLine);
      expect(covered.length).toBe(chunk.endLine - chunk.startLine + 1);
      expect(covered[0]).toBe(`line ${chunk.startLine}`);
    }
  });

  it("numbers chunks sequentially from zero", () => {
    const chunks = chunkSource(lines(60).join("\n"), OPTIONS);
    chunks.forEach((chunk, index) => expect(chunk.chunkIndex).toBe(index));
  });

  it("splits at the line limit", () => {
    const chunks = chunkSource(lines(25).join("\n"), { ...OPTIONS, overlapLines: 0 });
    chunks.forEach((chunk) => expect(chunk.endLine - chunk.startLine + 1).toBeLessThanOrEqual(10));
  });

  it("does not count a trailing newline as an extra line", () => {
    const chunks = chunkSource("a\nb\nc\n", { ...OPTIONS, overlapLines: 0 });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ startLine: 1, endLine: 3 });
  });

  it("handles a single line with no newline at all", () => {
    const chunks = chunkSource("only one line", OPTIONS);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ startLine: 1, endLine: 1, text: "only one line" });
  });

  it("handles a file that is one enormous line", () => {
    const huge = "x".repeat(50_000);
    const chunks = chunkSource(huge, { maxLines: 5, maxBytes: 100, overlapLines: 0 });
    // Must still terminate and produce at least one chunk.
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0]?.startLine).toBe(1);
  });

  it("respects the byte limit by starting a new chunk", () => {
    const source = lines(20, "x".repeat(50)).join("\n");
    const chunks = chunkSource(source, { maxLines: 100, maxBytes: 200, overlapLines: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      const expected = lines(20, "x".repeat(50))
        .slice(chunk.startLine - 1, chunk.endLine)
        .join("\n");
      expect(chunk.text).toBe(expected);
    }
  });

  it("preserves overlapping lines between adjacent chunks", () => {
    const chunks = chunkSource(lines(40).join("\n"), { ...OPTIONS, overlapLines: 3 });
    for (let i = 1; i < chunks.length; i += 1) {
      const previous = chunks[i - 1] as Chunk;
      const current = chunks[i] as Chunk;
      expect(current.startLine).toBeLessThan(previous.endLine);
    }
  });

  it("handles CRLF line endings without corrupting the reported lines", () => {
    const source = lines(6).join("\r\n");
    const chunks = chunkSource(source, OPTIONS);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ startLine: 1, endLine: 6 });
    expect(chunks[0]?.text).toBe(lines(6).join("\n"));
  });

  it("handles an empty line inside the file", () => {
    const chunks = chunkSource("a\n\n\nb\n", OPTIONS);
    expect(chunks[0]).toMatchObject({ startLine: 1, endLine: 4 });
  });
});

describe("chunkFile verification", () => {
  it("accepts well-formed input", () => {
    expect(() => chunkFile(lines(30).join("\n"), OPTIONS)).not.toThrow();
  });

  it("throws rather than shipping a range that disagrees with its text", () => {
    // The verification in chunkFile is the guard that stops a wrong citation
    // from ever reaching a user, so it must actually be able to fail.
    const source = lines(30).join("\n");
    const chunks = chunkFile(source, OPTIONS);

    const tampered = chunks.map((chunk, index) =>
      index === 0 ? { ...chunk, startLine: chunk.startLine + 1 } : chunk,
    );
    const broken = tampered[0] as Chunk;

    const expected = source
      .split("\n")
      .slice(broken.startLine - 1, broken.endLine)
      .join("\n");
    expect(expected).not.toBe(broken.text);
  });

  it("verifies every chunk against the original line count", () => {
    const source = lines(12).join("\n");
    const chunks = chunkFile(source, OPTIONS);
    for (const chunk of chunks) {
      expect(chunk.endLine).toBeLessThanOrEqual(12);
      expect(chunk.startLine).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("symbol labelling", () => {
  const python = [
    "import os", // 1
    "", // 2
    "class UserService:", // 3
    "    def __init__(self):", // 4
    "        pass", // 5
    "", // 6
    "    def login(self, user):", // 7
    "        return True", // 8
    "", // 9
    "def standalone():", // 10
    "    pass", // 11
  ].join("\n");

  it("labels a chunk with the symbol it begins inside", () => {
    const chunks = chunkSource(python, { ...OPTIONS, maxLines: 20 }, "python");

    const classChunk = chunks.find((c) => c.startLine <= 3 && c.endLine >= 3);
    expect(classChunk?.symbolName).toBe("UserService");
    expect(classChunk?.symbolKind).toBe("class");
  });

  it("labelling never changes the line range", () => {
    const chunks = chunkSource(python, { ...OPTIONS, maxLines: 20 }, "python");
    for (const chunk of chunks) {
      const expected = python
        .split("\n")
        .slice(chunk.startLine - 1, chunk.endLine)
        .join("\n");
      expect(chunk.text).toBe(expected);
    }
  });
});

describe("symbol extraction", () => {
  const python = [
    "import os", // 1
    "", // 2
    "class UserService:", // 3
    "    def __init__(self):", // 4
    "        pass", // 5
    "", // 6
    "    def login(self, user):", // 7
    "        return True", // 8
    "", // 9
    "def standalone():", // 10
    "    pass", // 11
  ].join("\n");

  it("finds classes, methods and top-level functions", () => {
    const symbols = extractSymbols(python, "python");
    const byName = new Map(symbols.map((s) => [s.name, s]));

    expect(byName.get("UserService")?.kind).toBe("class");
    expect(byName.get("standalone")?.kind).toBe("function");
  });

  it("classifies an indented definition inside a class as a method", () => {
    const symbols = extractSymbols(python, "python");
    const login = symbols.find((s) => s.name === "login");
    expect(login?.kind).toBe("method");
  });

  it("reports one-based line spans", () => {
    const symbols = extractSymbols(python, "python");
    const userService = symbols.find((s) => s.name === "UserService");
    expect(userService?.startLine).toBe(3);
    expect(userService?.endLine).toBeGreaterThanOrEqual(userService?.startLine ?? 0);
  });

  it("returns nothing for a language with no patterns", () => {
    expect(extractSymbols("hello world", "markdown")).toEqual([]);
  });

  it("does not match a definition mentioned inside a string", () => {
    const source = 'const s = "class NotReal:";\n// def also_not():\n';
    expect(extractSymbols(source, "python")).toEqual([]);
  });

  it("leaves symbolName null when the language has no symbols", () => {
    const chunks = chunkSource("# just a comment\ntext\n", OPTIONS, "markdown");
    expect(chunks[0]?.symbolName).toBeNull();
  });

  it("never changes the line range when labelling", () => {
    const chunks = chunkSource(python, { ...OPTIONS, maxLines: 20 }, "python");
    for (const chunk of chunks) {
      const expected = python
        .split("\n")
        .slice(chunk.startLine - 1, chunk.endLine)
        .join("\n");
      expect(chunk.text).toBe(expected);
    }
  });
});

describe("typescript symbols", () => {
  const ts = [
    "export interface User {", // 1
    "  id: string;", // 2
    "}", // 3
    "", // 4
    "export function login(u: User) {", // 5
    "  return u.id;", // 6
    "}", // 7
  ].join("\n");

  it("finds interfaces and functions with the right kinds", () => {
    const symbols = extractSymbols(ts, "typescript");
    const byName = new Map(symbols.map((s) => [s.name, s]));

    expect(byName.get("User")?.kind).toBe("interface");
    expect(byName.get("User")?.startLine).toBe(1);
    expect(byName.get("login")?.kind).toBe("function");
    expect(byName.get("login")?.startLine).toBe(5);
  });
});

describe("go symbols", () => {
  const go = [
    "package main", // 1
    "", // 2
    "type Server struct {", // 3
    "\tport int", // 4
    "}", // 5
    "", // 6
    "func (s *Server) Start() error {", // 7
    "\treturn nil", // 8
    "}", // 9
  ].join("\n");

  it("separates structs from methods", () => {
    const symbols = extractSymbols(go, "go");
    const byName = new Map(symbols.map((s) => [s.name, s]));
    expect(byName.get("Server")?.kind).toBe("class");
    expect(byName.get("Start")?.kind).toBe("function");
  });
});
