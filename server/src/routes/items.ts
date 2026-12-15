import { Router } from 'express';
import type { Services } from '../container.js';
import { notFound } from '../http/errors.js';
import { IdParam, ListItemsQuery, UpdateItemBody } from '../http/schemas.js';
import { itemDetail, itemSummary } from '../http/serialize.js';

export function itemsRouter({ items, chunks, ingest }: Services): Router {
  const router = Router();

  /** GET /items?type=&status=&tag=&q=&limit=&offset= — newest first. */
  router.get('/items', (req, res) => {
    const q = ListItemsQuery.parse(req.query);
    const { items: rows, total } = items.list({
      sourceType: q.type,
      status: q.status,
      tag: q.tag,
      search: q.q,
      limit: q.limit,
      offset: q.offset,
    });
    res.json({ items: rows.map(itemSummary), total, limit: q.limit, offset: q.offset, stats: items.stats() });
  });

  router.get('/items/:id', (req, res) => {
    const { id } = IdParam.parse(req.params);
    const item = items.get(id);
    if (!item) throw notFound('Item', id);
    res.json({ item: itemDetail(item), chunks: chunks.listForItem(id) });
  });

  router.patch('/items/:id', (req, res) => {
    const { id } = IdParam.parse(req.params);
    const patch = UpdateItemBody.parse(req.body);
    const item = items.updateMeta(id, patch);
    if (!item) throw notFound('Item', id);
    res.json({ item: itemSummary(item) });
  });

  router.delete('/items/:id', (req, res) => {
    const { id } = IdParam.parse(req.params);
    ingest.delete(id);
    res.status(204).end();
  });

  /** Re-run ingestion: retry a failed item or re-fetch a URL whose page changed. */
  router.post('/items/:id/reindex', (req, res) => {
    const { id } = IdParam.parse(req.params);
    res.status(202).json({ item: itemSummary(ingest.reindex(id)) });
  });

  router.get('/tags', (_req, res) => {
    res.json({ tags: items.allTags() });
  });

  return router;
}
