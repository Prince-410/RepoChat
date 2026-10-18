/**
 * Query planning.
 *
 * The point is to narrow retrieval with cheap, deterministic signals rather
 * than a model call: a question naming a file is overwhelmingly about that
 * file, and a question naming a symbol is overwhelmingly about that symbol.
 * Mis-detecting costs some recall; not detecting at all costs precision on
 * every question.
 *
 * Deliberately no LLM in this path. Planning must be reproducible and must not
 * be able to be talked into a different plan by adversarial input.
 */

export type QueryIntent =
  | "file" // names a specific file
  | "symbol" // names a function, class or identifier
  | "architecture" // asks about structure, layout or the whole project
  | "general"; // everything else

export interface QueryPlan {
  intent: QueryIntent;
  /** A path fragment to restrict retrieval to, when confidently detected. */
  pathHint: string | undefined;
  /** Identifiers the question mentions, used to bias symbol matches. */
  symbolHints: string[];
  /** More chunks to retrieve, because a broader question needs more coverage. */
  topK: number;
  /** Human-readable reason, recorded in retrieval diagnostics. */
  reason: string;
}

/** `app/api/v1/auth.py`, `src/routes/index.ts`, `foo.py` */
const PATH_PATTERN = /(?:^|[\s"'`(])([\w.-]+(?:\/[\w.-]+)*\.[A-Za-z]{1,6})\b/;

/**
 * Identifiers: snake_case, camelCase, PascalCase, dotted, or ALL_CAPS.
 * The dotted form allows an uppercase letter after the dot so `Foo.Bar` and
 * `requests.Session` both match.
 */
const SYMBOL_PATTERN =
  /\b(?:[a-z]+_[a-z_]+|[a-z]+[A-Z][A-Za-z]*|[A-Z][a-z]+[A-Z][A-Za-z]*|[A-Z][A-Z0-9_]{2,}|[a-z][A-Za-z0-9]*\.[A-Za-z_][A-Za-z0-9]*)\b/g;

/** Words that look like symbols but are ordinary English. */
const STOPWORDS = new Set([
  "i",
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "do",
  "does",
  "did",
  "can",
  "could",
  "should",
  "would",
  "will",
  "how",
  "what",
  "where",
  "when",
  "why",
  "which",
  "this",
  "that",
  "these",
  "those",
  "it",
  "its",
  "and",
  "or",
  "but",
  "not",
  "you",
  "your",
  "we",
  "our",
  "they",
  "their",
  "he",
  "she",
  "them",
  "us",
  "me",
  "my",
  "if",
  "in",
  "on",
  "at",
  "to",
  "for",
  "with",
  "from",
  "by",
  "of",
  "as",
  "is",
  "use",
  "used",
  "using",
  "get",
  "set",
  "new",
  "add",
  "run",
  "code",
  "file",
  "files",
  "project",
  "repo",
  "repository",
  "app",
  "function",
  "class",
  "method",
  "api",
  "server",
]);

const ARCHITECTURE_PATTERN =
  /\b(architecture|structure|layout|organi[sz]ed|overview|high[- ]level|whole (project|repo)|big picture|how is (it|the project|the repo) (built|structured|organi[sz]ed)|what does (it|the project) do|main components?|directories?|modules?)\b/i;

const FILE_PATTERN =
  /\b(this|that|the|read|open|show|explain|what(?:'s| is)|walk me through|contents? of)\s+(?:the\s+)?file\b/i;

/**
 * Extracts an explicit file path, if the question names one.
 * Returns undefined rather than a guess when nothing looks like a path.
 */
export function extractPathHint(question: string): string | undefined {
  const match = PATH_PATTERN.exec(question);
  if (!match) return undefined;
  const candidate = match[1];
  if (!candidate) return undefined;

  // A bare `1.5` or `e.g` is not a path.
  if (!/^[A-Za-z0-9_.-]/.test(candidate)) return undefined;
  const extension = candidate.slice(candidate.lastIndexOf(".") + 1).toLowerCase();
  if (!/^[a-z]{1,6}$/.test(extension)) return undefined;
  if (["e", "g", "i", "vs", "js", "ts", "py"].includes(extension)) {
    // "e.g." and "i.e." are common in questions; require a slash or a longer
    // stem to avoid treating them as filenames.
    if (!candidate.includes("/") && candidate.length <= 4) return undefined;
  }
  return candidate;
}

/** Identifiers worth biasing symbol search toward. */
export function extractSymbolHints(question: string): string[] {
  const matches = question.match(SYMBOL_PATTERN) ?? [];
  const hints = new Set<string>();

  for (const raw of matches) {
    const value = raw.toLowerCase();
    if (STOPWORDS.has(value)) continue;

    // A dotted match needs substance on both sides, so "e.g" and "i.e" in a
    // question are not mistaken for identifiers.
    const dot = raw.indexOf(".");
    if (dot !== -1) {
      if (dot < 2 || raw.length - dot - 1 < 2) continue;
    }

    // Require an actual signal: two words, an underscore, a capital hump, or a
    // dot. This filters out ordinary words entirely.
    const hasSignal =
      raw.includes("_") ||
      dot !== -1 ||
      /[a-z][A-Z]/.test(raw) ||
      /^[A-Z][a-z]+[A-Z]/.test(raw) ||
      /^[A-Z]{3,}$/.test(raw) ||
      raw.length > 12;
    if (!hasSignal) continue;
    hints.add(raw);
    if (hints.size >= 8) break;
  }

  return [...hints];
}

export function planQuery(question: string): QueryPlan {
  const trimmed = question.trim();
  const pathHint = extractPathHint(trimmed);
  const symbolHints = extractSymbolHints(trimmed);

  if (pathHint) {
    return {
      intent: "file",
      pathHint,
      symbolHints,
      topK: 12,
      reason: `question names the file ${pathHint}`,
    };
  }

  if (ARCHITECTURE_PATTERN.test(trimmed)) {
    return {
      intent: "architecture",
      pathHint: undefined,
      symbolHints,
      // A structural question needs breadth, not depth.
      topK: 30,
      reason: "question asks about overall structure",
    };
  }

  if (symbolHints.length > 0) {
    return {
      intent: "symbol",
      pathHint: undefined,
      symbolHints,
      topK: 18,
      reason: `question mentions ${symbolHints.slice(0, 3).join(", ")}`,
    };
  }

  return {
    intent: "general",
    pathHint: undefined,
    symbolHints,
    topK: 20,
    reason: "no specific file or symbol named",
  };
}

/** Whether the question looks like it needs the whole repository understood. */
export function isBroadQuestion(question: string): boolean {
  const plan = planQuery(question);
  return plan.intent === "architecture";
}
