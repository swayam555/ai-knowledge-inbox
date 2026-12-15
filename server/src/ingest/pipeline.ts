import type { Embedder } from '../ai/embeddings.js';
import type { ChunksRepo } from '../db/chunksRepo.js';
import type { ItemsRepo } from '../db/itemsRepo.js';
import { IngestError } from '../http/errors.js';
import type { Logger } from '../logger.js';
import type { VectorIndex } from '../rag/vectorIndex.js';
import { chunkText, type ChunkOptions } from './chunker.js';
import { extractText } from './extract.js';
import { fetchUrl, type FetchOptions } from './fetchUrl.js';

/** Pages with less readable text than this are almost always paywalls, SPAs or login walls. */
const MIN_TEXT_CHARS = 40;

export interface PipelineDeps {
  items: ItemsRepo;
  chunks: ChunksRepo;
  embedder: Embedder;
  index: VectorIndex;
  chunking: ChunkOptions;
  fetch: FetchOptions;
  log: Logger;
}

/**
 * The work done for one item, off the request path:
 * (fetch + extract, for URLs) → chunk → embed → store chunks → update vector index.
 * Idempotent: re-running it replaces the item's chunks, so retries are safe.
 */
export class IngestPipeline {
  constructor(private readonly deps: PipelineDeps) {}

  async process(itemId: string): Promise<void> {
    const { items, chunks, embedder, index, log } = this.deps;
    const item = items.get(itemId);
    if (!item) return; // deleted while queued
    items.setStatus(itemId, 'processing');
    const started = Date.now();

    let title = item.title;
    let text = item.rawContent;
    if (item.sourceType === 'url') {
      const page = await fetchUrl(item.url!, this.deps.fetch);
      const doc = extractText(page.body, page.contentType, new URL(page.finalUrl).hostname);
      title = item.title && item.title !== item.url ? item.title : doc.title;
      text = doc.text;
      if (text.length < MIN_TEXT_CHARS) {
        throw new IngestError('The page has no readable text (it may need JavaScript, a login, or be a paywall)', false);
      }
      items.setContent(itemId, title, text);
    }

    const pieces = chunkText(text, this.deps.chunking);
    if (pieces.length === 0) throw new IngestError('Nothing to index: the content is empty', false);

    // Prefixing the title gives short chunks the document's topic ("Q3 planning: we agreed...").
    const vectors = await embedder.embed(
      pieces.map((p) => `${title}\n${p.text}`),
      'document',
    );
    const ids = chunks.replaceForItem(
      itemId,
      pieces.map((p, i) => ({ ordinal: i, text: p.text, startOffset: p.start, endOffset: p.end, embedding: vectors[i]! })),
      embedder.modelId,
    );

    // The item may have been deleted while we were embedding.
    if (!items.get(itemId)) return;
    index.removeItem(itemId);
    ids.forEach((id, i) => index.add(id, itemId, vectors[i]!));
    items.markReady(itemId, ids.length);
    log.info({ itemId, sourceType: item.sourceType, chunks: ids.length, chars: text.length, ms: Date.now() - started }, 'item indexed');
  }
}
