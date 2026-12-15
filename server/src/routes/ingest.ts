import { Router } from 'express';
import type { Services } from '../container.js';
import { IngestBody } from '../http/schemas.js';
import { itemSummary } from '../http/serialize.js';

export function ingestRouter({ ingest }: Services): Router {
  const router = Router();

  /**
   * POST /ingest  { type: "note", content, title?, tags? } | { type: "url", url, title?, tags? }
   * 202 Accepted: the item is stored and queued; poll GET /items/:id until status is "ready".
   */
  router.post('/ingest', (req, res) => {
    const body = IngestBody.parse(req.body);
    const item = ingest.create(body);
    res.status(202).location(`/items/${item.id}`).json({ item: itemSummary(item) });
  });

  return router;
}
