/**
 * Rebuilding a whole file from its chunks.
 *
 * The chunker deliberately emits **overlapping** chunks, so consecutive chunks
 * repeat a few lines. Naively concatenating their text therefore duplicates
 * those lines, which is worse than it sounds: the file viewer numbers lines
 * positionally, so a duplicated overlap shifts every subsequent line number and
 * the reader sees a file that is not the file the citation points at.
 *
 * Chunks are emitted in ascending `start_line`, and each chunk's text is
 * exactly `lines[start_line - 1 .. end_line]` — the chunker verifies this and
 * throws otherwise. That invariant is what makes it safe to key on the absolute
 * line number rather than on position.
 */

/**
 * A chunk, in either of the two shapes this codebase uses.
 *
 * The in-memory chunker speaks camelCase (`startLine`); rows read back from
 * Postgres speak snake_case (`start_line`). Reassembly has to accept both,
 * because its two callers are exactly those two places — and silently reading
 * `undefined` from the wrong key yields a file that is one line long with no
 * error raised anywhere, which is the worst possible failure for a component
 * whose entire job is trustworthy line numbers.
 */
export interface SourceChunk {
  startLine?: number | undefined;
  endLine?: number | undefined;
  start_line?: number | undefined;
  end_line?: number | undefined;
  text: string;
}

function startOf(chunk: SourceChunk): number {
  const value = chunk.startLine ?? chunk.start_line;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(
      `chunk has no readable start line: ${JSON.stringify({
        startLine: chunk.startLine,
        start_line: chunk.start_line,
      })}`,
    );
  }
  return Math.trunc(value);
}

export function reassembleLines(chunks: SourceChunk[]): string {
  if (chunks.length === 0) return "";

  const lines: string[] = [];
  // Absolute line number -> already emitted.
  const emitted = new Set<number>();

  for (const chunk of [...chunks].sort((a, b) => startOf(a) - startOf(b))) {
    const startLine = startOf(chunk);
    const chunkLines = chunk.text.split("\n");

    for (let offset = 0; offset < chunkLines.length; offset += 1) {
      const lineNumber = startLine + offset;

      // Fill a gap rather than silently dropping it. A gap should not occur for
      // a contiguous file, but a missing line is worse shown as blank than
      // shifted.
      while (lines.length + 1 < lineNumber) lines.push("");
      if (lines.length + 1 > lineNumber) continue; // already covered

      if (!emitted.has(lineNumber)) {
        lines.push(chunkLines[offset]!);
        emitted.add(lineNumber);
      }
    }
  }

  return lines.join("\n");
}
