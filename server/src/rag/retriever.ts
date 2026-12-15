import type { Embedder } from '../ai/embeddings.js';
import type { ChunksRepo } from '../db/chunksRepo.js';
import type { RetrievedChunk } from '../types.js';
import { dot, type VectorIndex } from './vectorIndex.js';

/** How many candidates each retriever contributes before fusion. */
const CANDIDATES = 30;
/** Standard RRF damping constant (Cormack et al., 2009). */
const RRF_K = 60;

export interface RetrieveOptions {
  topK: number;
  /** Restrict the search to these items ("ask about this note"). */
  itemIds?: string[];
}

export interface Retrieval {
  chunks: RetrievedChunk[];
  /** Best cosine similarity among vector hits; used to decide if anything is relevant at all. */
  bestSimilarity: number | null;
  timings: { embedMs: number; searchMs: number };
}

/**
 * Hybrid retrieval: dense vectors catch paraphrases ("car" vs "automobile"),
 * BM25 catches exact terms embeddings blur (names, error codes, acronyms).
 * The two ranked lists are merged with Reciprocal Rank Fusion, which needs no
 * score calibration between the two very different scoring scales.
 */
export class Retriever {
  constructor(
    private readonly embedder: Embedder,
    private readonly index: VectorIndex,
    private readonly chunks: ChunksRepo,
    /** Weight of the keyword list in the fusion (vector list = 1). Tuned with `npm run eval`. */
    private readonly keywordWeight = 0.7,
  ) {}

  async retrieve(question: string, opts: RetrieveOptions): Promise<Retrieval> {
    const t0 = Date.now();
    const [queryVector] = await this.embedder.embed([question], 'query');
    const t1 = Date.now();

    const scope = opts.itemIds?.length ? new Set(opts.itemIds) : undefined;
    const vectorHits = this.index.search(queryVector!, CANDIDATES, scope);
    const ftsQuery = buildFtsQuery(question);
    const keywordHits = ftsQuery ? this.chunks.keywordSearch(ftsQuery, CANDIDATES, opts.itemIds) : [];

    const fused = new Map<number, { score: number; similarity: number | null; keywordRank: number | null }>();
    vectorHits.forEach((h, i) => {
      fused.set(h.chunkId, { score: 1 / (RRF_K + i + 1), similarity: h.similarity, keywordRank: null });
    });
    for (const h of keywordHits) {
      const entry = fused.get(h.chunkId) ?? { score: 0, similarity: null, keywordRank: null };
      entry.score += this.keywordWeight / (RRF_K + h.rank);
      entry.keywordRank = h.rank;
      fused.set(h.chunkId, entry);
    }

    const ranked = [...fused.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, opts.topK);
    const details = this.chunks.getMany(ranked.map(([id]) => id));

    // Keyword-only hits have no similarity yet; compute it so every result is comparable.
    const missing = ranked.filter(([, v]) => v.similarity === null).map(([id]) => id);
    const extraVectors = this.chunks.vectorsFor(missing);

    const chunks: RetrievedChunk[] = [];
    for (const [id, v] of ranked) {
      const c = details.get(id);
      if (!c) continue; // deleted between search and fetch
      const vec = extraVectors.get(id);
      const similarity = v.similarity ?? (vec && vec.length === queryVector!.length ? dot(queryVector!, vec) : null);
      chunks.push({ ...c, similarity, keywordRank: v.keywordRank, score: v.score });
    }

    return {
      chunks,
      bestSimilarity: vectorHits[0]?.similarity ?? null,
      timings: { embedMs: t1 - t0, searchMs: Date.now() - t1 },
    };
  }
}

const STOPWORDS = new Set(
  'a an and are as at be but by can did do does for from had has have how i in is it its me my of on or our so than that the their them then there these they this to was we were what when where which who why will with you your about into tell'.split(
    ' ',
  ),
);

/**
 * Turns free text into a safe FTS5 expression: quoted terms joined with OR.
 * Quoting neutralises FTS5 syntax characters a user might type (", *, :, -, NEAR...).
 */
export function buildFtsQuery(text: string): string | null {
  const terms = [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length > 1 && !STOPWORDS.has(t)))];
  if (terms.length === 0) return null;
  return terms
    .slice(0, 24)
    .map((t) => `"${t}"`)
    .join(' OR ');
}
