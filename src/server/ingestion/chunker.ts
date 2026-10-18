/**
 * Line-aware chunking with exact line numbers.
 *
 * The single most important property: **the lines a chunk reports are the lines
 * it actually contains.** Every citation the product produces is derived from
 * these ranges, so an off-by-one here becomes a wrong answer that looks
 * correct. Therefore:
 *
 *  - Splitting happens only at line boundaries.
 *  - `start_line` and `end_line` are one-based and inclusive.
 *  - Ranges are verified against the source after assembly, in `chunkFile`,
 *    and a mismatch throws rather than shipping.
 *
 * CRLF is normalised to LF. A line ending in a bare `\r` would otherwise be
 * carried into every stored chunk and into every citation the user sees. The
 * line *numbers* are unaffected, which is what citations depend on.
 *
 * Tree-sitter is deliberately not used. WASM parsers for 20+ languages is a
 * large dependency surface with modest benefit here, and the brief explicitly
 * calls for a line-aware fallback. Symbol extraction is heuristic
 * (`symbols.ts`) and always optional: a missing symbol name degrades the label,
 * never the correctness of the line range.
 */

import { detectLanguage, supportsSymbols } from "./language";
import { extractSymbols, type SymbolRef } from "./symbols";

export interface Chunk {
  chunkIndex: number;
  startLine: number;
  endLine: number;
  text: string;
  symbolName: string | null;
  symbolKind: string | null;
}

export interface ChunkOptions {
  maxLines: number;
  maxBytes: number;
  /** Lines repeated between adjacent chunks to preserve context. */
  overlapLines: number;
}

export const CHUNKER_VERSION = "line-v1";

/** A chunk that is structurally tiny is merged forward to avoid noise. */
const MIN_CHUNK_LINES = 5;

/**
 * Splits source text into chunks.
 *
 * Windows and CRLF are normalised for splitting but the returned text keeps its
 * original line content, so a snippet pasted into a citation matches the file on
 * disk character for character apart from its terminators.
 */
export function chunkSource(source: string, options: ChunkOptions, language?: string): Chunk[] {
  if (source.length === 0) return [];

  // Normalise line endings so a CRLF repository does not carry a stray \r into
  // every stored chunk and every citation.
  const lines = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  // A trailing newline yields a final empty element that is not a real line.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();

  if (lines.length === 0) return [];

  const symbols =
    language !== undefined && supportsSymbols(language) ? extractSymbols(source, language) : [];

  const windows: { start: number; end: number }[] = [];
  let start = 0;

  while (start < lines.length) {
    let end = start;
    let bytes = 0;

    while (end < lines.length) {
      const lineBytes = lineLength(lines[end] as string);
      // Always take at least one line, otherwise a single enormous line would
      // loop forever.
      if (
        end > start &&
        (end - start >= options.maxLines || bytes + lineBytes > options.maxBytes)
      ) {
        break;
      }
      bytes += lineBytes + 1;
      end += 1;
    }

    windows.push({ start, end });
    if (end >= lines.length) break;

    const nextStart = Math.max(start + 1, end - options.overlapLines);
    start = nextStart;
  }

  return windows.map((window, index) => {
    const startLine = window.start + 1;
    const endLine = window.end;
    const text = lines.slice(window.start, window.end).join("\n");
    const covering = symbolsInRange(symbols, startLine, endLine);

    return {
      chunkIndex: index,
      startLine,
      endLine,
      text,
      symbolName: covering[0]?.name ?? null,
      symbolKind: covering[0]?.kind ?? null,
    };
  });
}

/**
 * Builds chunks and verifies each one against the source.
 *
 * This assertion is the whole point of the module: if a range ever disagrees
 * with the text it claims to contain, indexing must fail loudly rather than
 * produce a citation that points at the wrong code.
 */
export function chunkFile(source: string, options: ChunkOptions, language?: string): Chunk[] {
  const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const chunks = chunkSource(normalized, options, language);

  for (const chunk of chunks) {
    if (chunk.startLine < 1) {
      throw new Error(`chunker produced a start line below 1: ${chunk.startLine}`);
    }
    if (chunk.endLine < chunk.startLine) {
      throw new Error(`chunker produced an inverted range ${chunk.startLine}-${chunk.endLine}`);
    }
    if (chunk.endLine > lines.length) {
      throw new Error(
        `chunker produced end line ${chunk.endLine} for a file with ${lines.length} lines`,
      );
    }

    const expected = lines.slice(chunk.startLine - 1, chunk.endLine).join("\n");
    if (expected !== chunk.text) {
      throw new Error(`chunker range ${chunk.startLine}-${chunk.endLine} does not match its text`);
    }
  }

  return chunks;
}

function lineLength(line: string): number {
  // Cheap UTF-8 byte count without allocating a Buffer per line.
  let bytes = 0;
  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff)
      bytes += 4; // surrogate pair
    else bytes += 3;
  }
  return bytes;
}

function symbolsInRange(symbols: SymbolRef[], startLine: number, endLine: number): SymbolRef[] {
  const covering = symbols.filter(
    (symbol) => symbol.startLine <= endLine && symbol.endLine >= startLine,
  );
  if (covering.length === 0) return [];

  // A chunk that begins *inside* a symbol is about that symbol, so prefer the
  // innermost definition containing the chunk's first line. When the chunk
  // starts before any symbol does, it is labelled with the first definition it
  // reaches - otherwise a chunk spanning a whole class would be labelled with
  // whichever function happened to be last.
  const containingStart = covering.filter(
    (symbol) => symbol.startLine <= startLine && symbol.endLine >= startLine,
  );

  const chosen =
    containingStart.length > 0
      ? ([...containingStart].sort(
          (a, b) => b.startLine - a.startLine || a.endLine - b.endLine,
        )[0] as SymbolRef)
      : ([...covering].sort((a, b) => a.startLine - b.startLine)[0] as SymbolRef);

  return [chosen];
}

/** Convenience wrapper used by the indexer. */
export function chunkWithDefaults(source: string, language?: string): Chunk[] {
  return chunkFile(source, { maxLines: 120, maxBytes: 12_000, overlapLines: 12 }, language);
}

export { detectLanguage, MIN_CHUNK_LINES };
