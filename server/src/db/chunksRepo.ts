import type { Chunk, SourceType } from '../types.js';
import { transaction, type Db } from './database.js';

export interface NewChunk {
  ordinal: number;
  text: string;
  startOffset: number;
  endOffset: number;
  embedding: Float32Array;
}

export interface StoredVector {
  chunkId: number;
  itemId: string;
  vector: Float32Array;
}

export interface ChunkWithItem extends Chunk {
  itemTitle: string;
  itemUrl: string | null;
  sourceType: SourceType;
}

interface ChunkRow {
  id: number;
  item_id: string;
  ordinal: number;
  text: string;
  start_offset: number;
  end_offset: number;
  title: string;
  url: string | null;
  source_type: SourceType;
}

const toVector = (blob: Uint8Array): Float32Array =>
  // Copy so the Float32Array is 4-byte aligned regardless of how SQLite handed us the buffer.
  new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));

export class ChunksRepo {
  constructor(private readonly db: Db) {}

  /** Replaces all chunks of an item atomically and returns the new chunk ids. */
  replaceForItem(itemId: string, chunks: NewChunk[], model: string): number[] {
    return transaction(this.db, () => {
      this.db.prepare('DELETE FROM chunks WHERE item_id = ?').run(itemId);
      const insert = this.db.prepare(
        `INSERT INTO chunks (item_id, ordinal, text, start_offset, end_offset, embedding, embedding_model)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      return chunks.map((c) => {
        const bytes = new Uint8Array(c.embedding.buffer, c.embedding.byteOffset, c.embedding.byteLength);
        return Number(insert.run(itemId, c.ordinal, c.text, c.startOffset, c.endOffset, bytes, model).lastInsertRowid);
      });
    });
  }

  /** Loads every stored vector; used once at boot to warm the in-memory index. */
  allVectors(model: string): StoredVector[] {
    const rows = this.db
      .prepare('SELECT id, item_id, embedding FROM chunks WHERE embedding_model = ?')
      .all(model) as unknown as { id: number; item_id: string; embedding: Uint8Array }[];
    return rows.map((r) => ({ chunkId: r.id, itemId: r.item_id, vector: toVector(r.embedding) }));
  }

  /** Chunks embedded with a different model than the current one (need re-indexing). */
  countStale(model: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM chunks WHERE embedding_model != ?').get(model) as { n: number }).n;
  }

  vectorsFor(chunkIds: number[]): Map<number, Float32Array> {
    if (chunkIds.length === 0) return new Map();
    const rows = this.db
      .prepare(`SELECT id, embedding FROM chunks WHERE id IN (${chunkIds.map(() => '?').join(',')})`)
      .all(...chunkIds) as unknown as { id: number; embedding: Uint8Array }[];
    return new Map(rows.map((r) => [r.id, toVector(r.embedding)]));
  }

  getMany(ids: number[]): Map<number, ChunkWithItem> {
    if (ids.length === 0) return new Map();
    const rows = this.db
      .prepare(
        `SELECT c.id, c.item_id, c.ordinal, c.text, c.start_offset, c.end_offset, i.title, i.url, i.source_type
         FROM chunks c JOIN items i ON i.id = c.item_id
         WHERE c.id IN (${ids.map(() => '?').join(',')})`,
      )
      .all(...ids) as unknown as ChunkRow[];
    return new Map(
      rows.map((r) => [
        r.id,
        {
          id: r.id,
          itemId: r.item_id,
          ordinal: r.ordinal,
          text: r.text,
          startOffset: r.start_offset,
          endOffset: r.end_offset,
          itemTitle: r.title,
          itemUrl: r.url,
          sourceType: r.source_type,
        },
      ]),
    );
  }

  listForItem(itemId: string): Chunk[] {
    const rows = this.db
      .prepare('SELECT id, item_id, ordinal, text, start_offset, end_offset FROM chunks WHERE item_id = ? ORDER BY ordinal')
      .all(itemId) as unknown as Omit<ChunkRow, 'title' | 'url' | 'source_type'>[];
    return rows.map((r) => ({
      id: r.id,
      itemId: r.item_id,
      ordinal: r.ordinal,
      text: r.text,
      startOffset: r.start_offset,
      endOffset: r.end_offset,
    }));
  }

  /**
   * BM25 keyword search over chunk text. `ftsQuery` must already be a safe FTS5
   * expression (see buildFtsQuery). Optionally restricted to a set of items.
   */
  keywordSearch(ftsQuery: string, limit: number, itemIds?: string[]): { chunkId: number; rank: number }[] {
    const scope = itemIds?.length ? `AND c.item_id IN (${itemIds.map(() => '?').join(',')})` : '';
    const rows = this.db
      .prepare(
        `SELECT c.id AS chunk_id, bm25(chunks_fts) AS score
         FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid
         JOIN items i ON i.id = c.item_id
         WHERE chunks_fts MATCH ? AND i.status = 'ready' ${scope}
         ORDER BY score LIMIT ?`,
      )
      .all(ftsQuery, ...(itemIds ?? []), limit) as unknown as { chunk_id: number; score: number }[];
    return rows.map((r, i) => ({ chunkId: r.chunk_id, rank: i + 1 }));
  }
}
