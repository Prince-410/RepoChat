// @vitest-environment node
/**
 * File reassembly from overlapping chunks.
 *
 * The chunker overlaps consecutive chunks on purpose, so this is where a
 * duplicated overlap would otherwise shift every line number in the file
 * viewer — and a citation that says line 51 would then point at the wrong
 * line of the wrong file. These tests pin the invariant that the rebuilt text
 * is byte-identical to the original file.
 */

import { describe, expect, it } from "vitest";

import { chunkFile, type ChunkOptions } from "./chunker";
import { reassembleLines } from "./reassemble";

const SOURCE = [
  "def login(user, password):",
  "    session = create_session(user.id)",
  "    if not check_password(password, user.password_hash):",
  "        raise InvalidCredentials()",
  "    return session",
  "",
  "",
  "def logout(session):",
  "    destroy_session(session)",
  "",
  "def current_user(request):",
  "    return request.session.get('user')",
].join("\n");

/**
 * `maxLines: 6` with a 3-line overlap is what forces several chunks for this
 * file. Without the overlap the reassembly tests would pass for the wrong
 * reason - they exist precisely to catch duplicated overlap.
 */
const OPTIONS: ChunkOptions = {
  maxLines: 6,
  maxBytes: 2000,
  overlapLines: 3,
};

const chunksFor = () => chunkFile(SOURCE, OPTIONS);

describe("reassembleLines", () => {
  it("rebuilds the original file exactly, despite overlapping chunks", () => {
    const chunks = chunksFor();
    // Guard the premise: if the chunker stopped overlapping, this test would
    // pass for the wrong reason.
    expect(chunks.length).toBeGreaterThan(1);

    expect(reassembleLines(chunks)).toBe(SOURCE);
  });

  it("produces no duplicated overlap lines", () => {
    const chunks = chunksFor();
    const rebuilt = reassembleLines(chunks).split("\n");
    expect(rebuilt).toEqual(SOURCE.split("\n"));
  });

  it("keeps line numbering aligned with the source", () => {
    const chunks = chunksFor();
    const rebuilt = reassembleLines(chunks).split("\n");

    // Every line the chunker claims to cover must hold the same text it saw.
    for (const chunk of chunks) {
      for (let line = chunk.startLine; line <= chunk.endLine; line += 1) {
        expect(rebuilt[line - 1]).toBe(SOURCE.split("\n")[line - 1]);
      }
    }
  });

  it("handles a single chunk", () => {
    const chunks = chunkFile("one\ntwo\nthree\nfour\nfive\nsix\nseven\neight", OPTIONS);
    expect(reassembleLines(chunks)).toBe("one\ntwo\nthree\nfour\nfive\nsix\nseven\neight");
  });

  it("handles no chunks", () => {
    expect(reassembleLines([])).toBe("");
  });

  it("does not duplicate when chunks arrive out of order", () => {
    const chunks = chunksFor();
    const shuffled = [...chunks].reverse();
    expect(reassembleLines(shuffled)).toBe(SOURCE);
  });

  it("leaves no line missing when a chunk is absent", () => {
    // A dropped chunk must not shift the rest of the file: the gap is filled
    // rather than everything after it sliding up.
    const chunks = chunksFor();
    const withoutMiddle = chunks.filter((chunk) => chunk !== chunks[1]);
    const rebuilt = reassembleLines(withoutMiddle);

    const lastChunk = withoutMiddle[withoutMiddle.length - 1]!;
    const lastLine = SOURCE.split("\n")[lastChunk.endLine - 1];
    expect(rebuilt.split("\n")[lastChunk.endLine - 1]).toBe(lastLine);
  });

  it("reads snake_case database rows as readily as camelCase chunks", () => {
    // The two callers speak different dialects. Reading the wrong key used to
    // yield a one-line file with no error at all.
    const asRows = chunksFor().map((chunk) => ({
      start_line: chunk.startLine,
      end_line: chunk.endLine,
      text: chunk.text,
    }));
    expect(reassembleLines(asRows)).toBe(SOURCE);
  });

  it("throws rather than returning nonsense when a chunk has no usable start", () => {
    expect(() =>
      reassembleLines([{ start_line: undefined, end_line: 3, text: "a\nb\nc" }]),
    ).toThrow(/no readable start line/);
  });
});
