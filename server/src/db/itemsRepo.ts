import type { Item, ItemStatus, SourceType } from '../types.js';
import { nowIso, type Db } from './database.js';

interface ItemRow {
  id: string;
  source_type: SourceType;
  title: string;
  url: string | null;
  raw_content: string;
  content_hash: string;
  tags: string;
  status: ItemStatus;
  error: string | null;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}

const toItem = (r: ItemRow): Item => ({
  id: r.id,
  sourceType: r.source_type,
  title: r.title,
  url: r.url,
  rawContent: r.raw_content,
  contentHash: r.content_hash,
  tags: JSON.parse(r.tags) as string[],
  status: r.status,
  error: r.error,
  chunkCount: r.chunk_count,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export interface NewItem {
  id: string;
  sourceType: SourceType;
  title: string;
  url: string | null;
  rawContent: string;
  contentHash: string;
  tags: string[];
}

export interface ListItemsFilter {
  sourceType?: SourceType;
  status?: ItemStatus;
  tag?: string;
  search?: string;
  limit: number;
  offset: number;
}

export class ItemsRepo {
  constructor(private readonly db: Db) {}

  insert(item: NewItem): Item {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO items (id, source_type, title, url, raw_content, content_hash, tags, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(item.id, item.sourceType, item.title, item.url, item.rawContent, item.contentHash, JSON.stringify(item.tags), ts, ts);
    return this.get(item.id)!;
  }

  get(id: string): Item | null {
    const row = this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) as ItemRow | undefined;
    return row ? toItem(row) : null;
  }

  findByHash(sourceType: SourceType, contentHash: string): Item | null {
    const row = this.db
      .prepare('SELECT * FROM items WHERE source_type = ? AND content_hash = ?')
      .get(sourceType, contentHash) as ItemRow | undefined;
    return row ? toItem(row) : null;
  }

  list(filter: ListItemsFilter): { items: Item[]; total: number } {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.sourceType) {
      where.push('source_type = ?');
      params.push(filter.sourceType);
    }
    if (filter.status) {
      where.push('status = ?');
      params.push(filter.status);
    }
    if (filter.tag) {
      where.push('EXISTS (SELECT 1 FROM json_each(items.tags) WHERE value = ?)');
      params.push(filter.tag);
    }
    if (filter.search) {
      where.push("(title LIKE ? ESCAPE '\\' OR raw_content LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')");
      const like = `%${filter.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      params.push(like, like, like);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM items ${clause}`).get(...params) as { n: number }).n;
    const rows = this.db
      .prepare(`SELECT * FROM items ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, filter.limit, filter.offset) as unknown as ItemRow[];
    return { items: rows.map(toItem), total };
  }

  setStatus(id: string, status: ItemStatus, error: string | null = null): void {
    this.db.prepare('UPDATE items SET status = ?, error = ?, updated_at = ? WHERE id = ?').run(status, error, nowIso(), id);
  }

  /** Called once a URL has been fetched: store what we actually indexed. */
  setContent(id: string, title: string, rawContent: string): void {
    this.db
      .prepare('UPDATE items SET title = ?, raw_content = ?, updated_at = ? WHERE id = ?')
      .run(title, rawContent, nowIso(), id);
  }

  markReady(id: string, chunkCount: number): void {
    this.db
      .prepare("UPDATE items SET status = 'ready', error = NULL, chunk_count = ?, updated_at = ? WHERE id = ?")
      .run(chunkCount, nowIso(), id);
  }

  updateMeta(id: string, patch: { title?: string; tags?: string[] }): Item | null {
    const current = this.get(id);
    if (!current) return null;
    this.db
      .prepare('UPDATE items SET title = ?, tags = ?, updated_at = ? WHERE id = ?')
      .run(patch.title ?? current.title, JSON.stringify(patch.tags ?? current.tags), nowIso(), id);
    return this.get(id);
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM items WHERE id = ?').run(id).changes) > 0;
  }

  stats(): Record<ItemStatus, number> & { total: number } {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM items GROUP BY status').all() as unknown as {
      status: ItemStatus;
      n: number;
    }[];
    const out = { pending: 0, processing: 0, ready: 0, failed: 0, total: 0 };
    for (const r of rows) {
      out[r.status] = r.n;
      out.total += r.n;
    }
    return out;
  }

  allTags(): { tag: string; count: number }[] {
    return this.db
      .prepare('SELECT value AS tag, COUNT(*) AS count FROM items, json_each(items.tags) GROUP BY value ORDER BY count DESC, tag')
      .all() as unknown as { tag: string; count: number }[];
  }
}
