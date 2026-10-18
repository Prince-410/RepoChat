/**
 * Heuristic symbol extraction.
 *
 * A regex, not a parser. For each supported language we recognise the shape of
 * a top-level definition and record its line span. This is used only to *label*
 * a chunk ("this chunk contains `login`"), never to decide what text belongs to
 * it - chunk boundaries come from `chunker.ts` and are verified against the
 * source.
 *
 * Consequence: a missed or slightly wrong symbol degrades a label. It cannot
 * corrupt a citation, because citations are built from verified line ranges.
 */

export type SymbolKind = "function" | "class" | "method" | "interface" | "type" | "constant";

export interface SymbolRef {
  name: string;
  kind: SymbolKind;
  startLine: number;
  endLine: number;
}

/** Indentation that marks a definition as nested inside a class. */
const METHOD_INDENT = /^\s{2,}/;

interface Pattern {
  regex: RegExp;
  kind: SymbolKind;
}

const JAVASCRIPT_PATTERNS: Pattern[] = [
  {
    regex: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
    kind: "function",
  },
  { regex: /^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: "class" },
  {
    regex: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/,
    kind: "function",
  },
  { regex: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Z][A-Z0-9_]*)\s*=/, kind: "constant" },
];

/** TypeScript is JavaScript plus type declarations. */
const TYPESCRIPT_PATTERNS: Pattern[] = [
  ...JAVASCRIPT_PATTERNS,
  { regex: /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: "interface" },
  { regex: /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/, kind: "type" },
  { regex: /^\s*(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/, kind: "class" },
];

const PATTERNS: Readonly<Record<string, Pattern[]>> = {
  python: [
    { regex: /^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/, kind: "class" },
    { regex: /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)/, kind: "function" },
  ],
  javascript: JAVASCRIPT_PATTERNS,
  go: [
    { regex: /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)/, kind: "function" },
    { regex: /^\s*type\s+([A-Za-z_][\w]*)\s+struct\b/, kind: "class" },
    { regex: /^\s*type\s+([A-Za-z_][\w]*)\s+interface\b/, kind: "interface" },
  ],
  rust: [
    { regex: /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][\w]*)/, kind: "function" },
    { regex: /^\s*(?:pub\s+)?struct\s+([A-Za-z_][\w]*)/, kind: "class" },
    { regex: /^\s*(?:pub\s+)?enum\s+([A-Za-z_][\w]*)/, kind: "class" },
    { regex: /^\s*(?:pub\s+)?trait\s+([A-Za-z_][\w]*)/, kind: "interface" },
  ],
  java: [
    {
      regex:
        /^\s*(?:public|private|protected)?\s*(?:final\s+|abstract\s+)?class\s+([A-Za-z_][\w]*)/,
      kind: "class",
    },
    {
      regex: /^\s*(?:public|private|protected)\s+(?:static\s+)?[\w<>[\]]+\s+([A-Za-z_][\w]*)\s*\(/,
      kind: "method",
    },
    { regex: /^\s*interface\s+([A-Za-z_][\w]*)/, kind: "interface" },
  ],
  c: [
    { regex: /^\s*(?:static\s+)?[\w*]+\s+\**([A-Za-z_][\w]*)\s*\([^;]*\)\s*\{/, kind: "function" },
    { regex: /^\s*(?:typedef\s+)?struct\s+([A-Za-z_][\w]*)/, kind: "class" },
  ],
  shell: [{ regex: /^\s*(?:function\s+)?([A-Za-z_][\w]*)\s*\(\)\s*\{/, kind: "function" }],
  ruby: [
    { regex: /^\s*class\s+([A-Za-z_][\w:]*)/, kind: "class" },
    { regex: /^\s*module\s+([A-Za-z_][\w:]*)/, kind: "class" },
    { regex: /^\s*def\s+([A-Za-z_][\w?!=]*)/, kind: "function" },
  ],
  php: [
    { regex: /^\s*(?:abstract\s+|final\s+)?class\s+([A-Za-z_][\w]*)/, kind: "class" },
    { regex: /^\s*(?:public|private|protected)?\s*function\s+([A-Za-z_][\w]*)/, kind: "method" },
  ],
  csharp: [
    {
      regex:
        /^\s*(?:public|private|protected|internal)?\s*(?:sealed\s+|abstract\s+|static\s+)*class\s+([A-Za-z_][\w]*)/,
      kind: "class",
    },
    {
      regex:
        /^\s*(?:public|private|protected|internal)\s+(?:async\s+)?[\w<>[\]]+\s+([A-Za-z_][\w]*)\s*\(/,
      kind: "method",
    },
    { regex: /^\s*interface\s+([A-Za-z_][\w]*)/, kind: "interface" },
  ],
  swift: [
    { regex: /^\s*(?:public\s+|private\s+|final\s+)*class\s+([A-Za-z_][\w]*)/, kind: "class" },
    { regex: /^\s*(?:public\s+|private\s+)?func\s+([A-Za-z_][\w]*)/, kind: "function" },
    { regex: /^\s*struct\s+([A-Za-z_][\w]*)/, kind: "class" },
  ],
  lua: [{ regex: /^\s*(?:local\s+)?function\s+([A-Za-z_][\w.:]*)/, kind: "function" }],
  kotlin: [
    { regex: /^\s*(?:data\s+|sealed\s+|open\s+)?class\s+([A-Za-z_][\w]*)/, kind: "class" },
    { regex: /^\s*(?:private\s+|public\s+|internal\s+)?fun\s+([A-Za-z_][\w]*)/, kind: "function" },
  ],
  scala: [
    { regex: /^\s*(?:case\s+)?class\s+([A-Za-z_][\w]*)/, kind: "class" },
    { regex: /^\s*(?:private\s+)?def\s+([A-Za-z_][\w]*)/, kind: "function" },
  ],
  dart: [
    { regex: /^\s*(?:abstract\s+)?class\s+([A-Za-z_][\w]*)/, kind: "class" },
    { regex: /^\s*[\w<>[\]?]+\s+([A-Za-z_][\w]*)\s*\([^)]*\)\s*(?:async\s*)?\{/, kind: "method" },
  ],
  elixir: [
    { regex: /^\s*defmodule\s+([A-Za-z_][\w.]*)/, kind: "class" },
    { regex: /^\s*def(?:p)?\s+([A-Za-z_][\w?!]*)/, kind: "function" },
  ],
  typescript: TYPESCRIPT_PATTERNS,
};

/**
 * Best-effort symbol list with line spans.
 *
 * `endLine` is estimated as the line before the next symbol starts, or the last
 * line of the file. It is only used to decide which symbol "covers" a chunk.
 */
export function extractSymbols(source: string, language: string): SymbolRef[] {
  const patterns = PATTERNS[language];
  if (!patterns) return [];

  const lines = source.split("\n");
  if (lines.length === 0) return [];

  const found: SymbolRef[] = [];
  let currentClassLine: number | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (line.trim() === "") continue;

    for (const pattern of patterns) {
      const match = pattern.regex.exec(line);
      if (!match) continue;
      const name = match[1];
      if (!name) continue;

      let kind = pattern.kind;
      // In class-like languages an indented definition is a method.
      if (
        kind === "function" &&
        currentClassLine !== undefined &&
        i > currentClassLine &&
        METHOD_INDENT.test(line)
      ) {
        kind = "method";
      }
      if (kind === "class") currentClassLine = i;

      found.push({ name, kind, startLine: i + 1, endLine: lines.length });
      break;
    }
  }

  // Close each symbol where the next one begins.
  for (let i = 0; i < found.length; i += 1) {
    const next = found[i + 1];
    found[i]!.endLine = next ? Math.max(next.startLine - 1, found[i]!.startLine) : lines.length;
  }

  return found;
}

/** True when the line is a comment in the given language. */
export function isCommentLine(line: string, language: string): boolean {
  const trimmed = line.trim();
  if (trimmed.startsWith("//")) return true;
  if (trimmed.startsWith("#")) return true;
  if (trimmed.startsWith("--")) return true;
  if (trimmed.startsWith("/*") || trimmed.startsWith("*")) return true;
  if (language === "python" && trimmed.startsWith('"""')) return true;
  return false;
}
