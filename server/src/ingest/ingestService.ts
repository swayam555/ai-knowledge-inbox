import { createHash, randomUUID } from 'node:crypto';
import type { ItemsRepo } from '../db/itemsRepo.js';
import type { JobsRepo } from '../db/jobsRepo.js';
import { AppError, notFound } from '../http/errors.js';
import type { IngestWorker } from '../jobs/worker.js';
import type { VectorIndex } from '../rag/vectorIndex.js';
import type { Item } from '../types.js';
import { normalizeWhitespace } from './extract.js';

export type IngestInput =
  | { type: 'note'; content: string; title?: string; tags: string[] }
  | { type: 'url'; url: string; title?: string; tags: string[] };

/**
 * The synchronous half of ingestion: validate, de-duplicate, persist the raw item,
 * enqueue the heavy work and return immediately (HTTP 202). The worker does the rest.
 */
export class IngestService {
  constructor(
    private readonly items: ItemsRepo,
    private readonly jobs: JobsRepo,
    private readonly index: VectorIndex,
    private readonly worker: IngestWorker,
    private readonly maxAttempts: number,
  ) {}

  create(input: IngestInput): Item {
    const id = randomUUID();
    let item: Item;
    if (input.type === 'note') {
      const content = normalizeWhitespace(input.content);
      const hash = sha256(content.toLowerCase());
      this.assertNew('note', hash);
      item = this.items.insert({
        id,
        sourceType: 'note',
        title: input.title?.trim() || deriveTitle(content),
        url: null,
        rawContent: content,
        contentHash: hash,
        tags: input.tags,
      });
    } else {
      const url = canonicalUrl(input.url);
      const hash = sha256(url);
      this.assertNew('url', hash);
      item = this.items.insert({
        id,
        sourceType: 'url',
        title: input.title?.trim() || url,
        url,
        rawContent: '',
        contentHash: hash,
        tags: input.tags,
      });
    }
    this.jobs.enqueue(item.id, this.maxAttempts);
    this.worker.wake();
    return item;
  }

  /** Re-runs ingestion for an item (retry a failure, or re-fetch a URL that changed). */
  reindex(id: string): Item {
    const item = this.items.get(id);
    if (!item) throw notFound('Item', id);
    if (item.status === 'pending' || item.status === 'processing') {
      throw new AppError(409, 'already_processing', 'This item is already being processed');
    }
    this.items.setStatus(id, 'pending');
    this.jobs.enqueue(id, this.maxAttempts);
    this.worker.wake();
    return this.items.get(id)!;
  }

  delete(id: string): void {
    if (!this.items.delete(id)) throw notFound('Item', id);
    this.index.removeItem(id);
  }

  private assertNew(sourceType: 'note' | 'url', hash: string): void {
    const existing = this.items.findByHash(sourceType, hash);
    if (existing) {
      throw new AppError(409, 'duplicate', `This ${sourceType} is already in your inbox`, { itemId: existing.id });
    }
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** First line (or first ~80 chars) of a note, used when the user gives no title. */
export function deriveTitle(content: string): string {
  const firstLine = content.split('\n').find((l) => l.trim())?.trim() ?? 'Untitled note';
  const clean = firstLine.replace(/^#+\s*/, '');
  return clean.length > 80 ? `${clean.slice(0, 79).replace(/\s+\S*$/, '')}…` : clean;
}

/** Same page, same key: lowercase host, no fragment, no trailing slash, no tracking params. */
export function canonicalUrl(raw: string): string {
  const u = new URL(raw.trim());
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|mc_)/i.test(key)) u.searchParams.delete(key);
  }
  let s = u.toString();
  if (u.pathname !== '/' && s.endsWith('/') && !u.search) s = s.slice(0, -1);
  return s;
}
