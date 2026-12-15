import { Router } from 'express';
import type { Services } from '../container.js';

export function healthRouter(s: Services): Router {
  const router = Router();

  /** Liveness + a snapshot of what the system is configured to do. */
  router.get('/health', (_req, res) => {
    let db = 'ok';
    try {
      s.db.prepare('SELECT 1').get();
    } catch {
      db = 'error';
    }
    res.status(db === 'ok' ? 200 : 503).json({
      status: db === 'ok' ? 'ok' : 'degraded',
      db,
      embedder: s.embedder.modelId,
      answerMode: s.answers.mode,
      llmModel: s.llm?.model ?? null,
      indexedChunks: s.index.size,
      items: s.items.stats(),
      jobs: s.jobs.counts(),
    });
  });

  return router;
}
