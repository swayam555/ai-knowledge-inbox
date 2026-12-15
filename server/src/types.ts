export type SourceType = 'note' | 'url';
export type ItemStatus = 'pending' | 'processing' | 'ready' | 'failed';

export interface Item {
  id: string;
  sourceType: SourceType;
  title: string;
  url: string | null;
  rawContent: string;
  contentHash: string;
  tags: string[];
  status: ItemStatus;
  error: string | null;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Chunk {
  id: number;
  itemId: string;
  ordinal: number;
  text: string;
  startOffset: number;
  endOffset: number;
}

/** A chunk returned by retrieval, with the scores that got it there. */
export interface RetrievedChunk extends Chunk {
  itemTitle: string;
  itemUrl: string | null;
  sourceType: SourceType;
  /** Cosine similarity to the question (null when only keyword search found it). */
  similarity: number | null;
  /** 1-based rank in the keyword (BM25) list, if it appeared there. */
  keywordRank: number | null;
  /** Reciprocal-rank-fusion score used for the final ordering. */
  score: number;
}

export interface Citation {
  /** The [n] marker used in the answer text. */
  ref: number;
  itemId: string;
  itemTitle: string;
  itemUrl: string | null;
  sourceType: SourceType;
  chunkId: number;
  snippet: string;
  similarity: number | null;
  score: number;
  cited: boolean;
}

export type AnswerMode = 'llm' | 'extractive' | 'no_context';

export interface QueryResult {
  id: string;
  question: string;
  answer: string;
  mode: AnswerMode;
  model: string | null;
  sources: Citation[];
  latencyMs: number;
  createdAt: string;
}
