/** Mirrors the server's response shapes. */
export type SourceType = 'note' | 'url';
export type ItemStatus = 'pending' | 'processing' | 'ready' | 'failed';

export interface ItemSummary {
  id: string;
  sourceType: SourceType;
  title: string;
  url: string | null;
  tags: string[];
  status: ItemStatus;
  error: string | null;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
  preview: string;
  contentLength: number;
}

export interface ItemDetail extends Omit<ItemSummary, 'preview' | 'contentLength'> {
  rawContent: string;
}

export interface Chunk {
  id: number;
  ordinal: number;
  text: string;
  startOffset: number;
  endOffset: number;
}

export interface ItemStats {
  pending: number;
  processing: number;
  ready: number;
  failed: number;
  total: number;
}

export interface ItemsPage {
  items: ItemSummary[];
  total: number;
  limit: number;
  offset: number;
  stats: ItemStats;
}

export interface Citation {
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
  notice?: string | null;
}

export interface Health {
  status: string;
  embedder: string;
  answerMode: 'llm' | 'extractive';
  llmModel: string | null;
  indexedChunks: number;
  items: ItemStats;
}

export type IngestInput =
  | { type: 'note'; content: string; title?: string; tags?: string[] }
  | { type: 'url'; url: string; title?: string; tags?: string[] };

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}
