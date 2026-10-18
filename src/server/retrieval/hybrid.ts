/**
 * Hybrid retrieval: fuse semantic and lexical results.
 *
 * Reciprocal Rank Fusion rather than a weighted score average. Vector cosine
 * similarity and `ts_rank_cd` live on completely different scales - a vector
 * score of 0.82 means something quite different from a lexical rank of 0.82 -
 * so blending them with fixed weights is arbitrary. RRF only uses *positions*,
 * which are comparable by construction:
 *
 *     score(d) = sum over rankers of 1 / (k + rank(d))
 *
 * k = 60 is the value from the original RRF paper; it damps the influence of
 * the very top hits so one method cannot dominate on rank alone.
 *
 * A document found by both methods outranks one found by only a single method,
 * which is exactly the behaviour wanted: agreement between a semantic and a
 * lexical match is stronger evidence than either alone.
 */

export interface RetrievedChunk {
  id: string;
  fileId: string;
  path: string;
  language: string | null;
  startLine: number;
  endLine: number;
  symbolName: string | null;
  symbolKind: string | null;
  text: string;
  commitSha: string;
  /** Raw score from the method that produced it. Never shown to a user. */
  rawScore: number;
  /** Which methods found this chunk. */
  methods: ("vector" | "lexical")[];
}

export interface FusedChunk extends RetrievedChunk {
  /** Rank-fusion score in (0, ~0.033]. Higher is better. */
  fusionScore: number;
  rank: number;
  /** Position in each method that found it, for evidence scoring. */
  vectorRank: number | undefined;
  lexicalRank: number | undefined;
}

const RRF_K = 60;

export interface FusionOptions {
  /** Overrides for testing; defaults give lexical a slight edge on exact names. */
  vectorWeight?: number;
  lexicalWeight?: number;
  topK?: number;
}

export function fuse(
  vectorResults: RetrievedChunk[],
  lexicalResults: RetrievedChunk[],
  options: FusionOptions = {},
): FusedChunk[] {
  const vectorWeight = options.vectorWeight ?? 1;
  const lexicalWeight = options.lexicalWeight ?? 1;
  const topK = options.topK ?? 20;

  const scores = new Map<string, FusedChunk>();
  const positions = new Map<string, number>();

  const add = (results: RetrievedChunk[], method: "vector" | "lexical", weight: number) => {
    results.forEach((chunk, index) => {
      const rank = index + 1;
      const existing = scores.get(chunk.id);
      const contribution = weight / (RRF_K + rank);

      if (existing) {
        existing.fusionScore += contribution;
        if (!existing.methods.includes(method)) existing.methods.push(method);
        if (chunk.rawScore > existing.rawScore) existing.rawScore = chunk.rawScore;
      } else {
        // The creating method counts too, otherwise a chunk found only by the
        // vector search would report no methods at all.
        scores.set(chunk.id, {
          ...chunk,
          methods: [method],
          fusionScore: contribution,
          rank: 0,
          vectorRank: undefined,
          lexicalRank: undefined,
        });
        positions.set(chunk.id, positions.size);
      }

      const entry = scores.get(chunk.id);
      if (entry) {
        if (method === "vector") entry.vectorRank = rank;
        else entry.lexicalRank = rank;
      }
    });
  };

  add(vectorResults, "vector", vectorWeight);
  add(lexicalResults, "lexical", lexicalWeight);

  const fused = [...scores.values()].sort((a, b) => {
    if (b.fusionScore !== a.fusionScore) return b.fusionScore - a.fusionScore;
    // Stable tie-break so identical evidence always orders the same way.
    return (positions.get(a.id) ?? 0) - (positions.get(b.id) ?? 0);
  });

  return fused.slice(0, topK).map((chunk, index) => ({ ...chunk, rank: index + 1 }));
}

/**
 * Normalizes into 0..1 for display.
 *
 * Two independent components, weighted deliberately:
 *
 * Three components, because no single one is honest on its own:
 *
 *   topAgreement  - did both methods find the best chunk?
 *   corroboration - how many of the top results did both methods find?
 *   rankQuality   - how far down the finding method(s) placed it
 *
 * Why not just score the top hit? Whatever chunk ranks first is by definition
 * near the top of at least one method, so a top-hit score has a floor around
 * 0.6 no matter how thin the evidence. "Weak" would be unreachable. Breadth of
 * corroboration has real range: a single-method result set scores low, one
 * where semantic and lexical search repeatedly agree scores high.
 *
 * This is **retrieval relevance**, not a probability that the answer is
 * correct. It says how well the retrieved text matched the question; it says
 * nothing about whether the model will use it correctly. The UI labels it as
 * an evidence score for exactly this reason.
 */
export function toEvidenceScore(
  fused: FusedChunk[],
): { value: number; label: "strong" | "moderate" | "weak" } | null {
  const best = fused[0];
  if (!best) return null;

  const topAgreement = best.methods.length / 2;

  // How much of the top of the result set both methods independently found.
  const CORROBORATION_DEPTH = 5;
  const topSlice = fused.slice(0, CORROBORATION_DEPTH);
  const corroborated = topSlice.filter((chunk) => chunk.methods.length === 2).length;
  const corroboration = corroborated / Math.max(topSlice.length, 1);

  const findingRanks = [best.vectorRank, best.lexicalRank].filter(
    (value): value is number => value !== undefined,
  );
  const spread = Math.max(fused.length - 1, 1);
  const worstFindingRank = findingRanks.length > 0 ? Math.max(...findingRanks) : 1;
  const rankQuality = Math.max(0, 1 - (worstFindingRank - 1) / spread);

  const value = Math.min(
    1,
    Math.max(0, topAgreement * 0.45 + corroboration * 0.35 + rankQuality * 0.2),
  );

  const label = value >= 0.7 ? "strong" : value >= 0.45 ? "moderate" : "weak";
  return { value: Number(value.toFixed(3)), label };
}
