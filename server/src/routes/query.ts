import { Router, type Request, type Response } from 'express';
import type { Services } from '../container.js';
import { notFound } from '../http/errors.js';
import { HistoryQuery, IdParam, QueryBody } from '../http/schemas.js';

export function queryRouter({ answers, queries, config }: Services): Router {
  const router = Router();

  /**
   * POST /query  { question, topK?, itemIds? }
   * Returns { answer, mode, sources[] } as JSON, or — when the client sends
   * `Accept: text/event-stream` — streams `sources`, `token` and `done` events.
   */
  router.post('/query', async (req, res) => {
    const body = QueryBody.parse(req.body);
    const opts = { question: body.question, topK: body.topK ?? config.TOP_K, itemIds: body.itemIds };

    if (req.get('accept')?.includes('text/event-stream')) {
      await streamAnswer(req, res, opts, answers);
      return;
    }
    const result = await answers.ask(opts);
    res.json(result);
  });

  router.get('/queries', (req, res) => {
    const { limit } = HistoryQuery.parse(req.query);
    res.json({ queries: queries.list(limit) });
  });

  router.get('/queries/:id', (req, res) => {
    const { id } = IdParam.parse(req.params);
    const q = queries.get(id);
    if (!q) throw notFound('Query', id);
    res.json(q);
  });

  router.delete('/queries', (_req, res) => {
    res.json({ deleted: queries.clear() });
  });

  return router;
}

async function streamAnswer(
  req: Request,
  res: Response,
  opts: { question: string; topK: number; itemIds?: string[] },
  answers: Services['answers'],
): Promise<void> {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  // Stop paying for tokens if the user closes the tab or clicks "stop".
  const abort = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) abort.abort();
  });

  try {
    const result = await answers.ask({
      ...opts,
      signal: abort.signal,
      onSources: (sources) => send('sources', { sources }),
      onToken: (delta) => send('token', { delta }),
    });
    send('done', result);
  } catch (err) {
    if (abort.signal.aborted) {
      req.log.info('client disconnected mid-answer');
      return;
    }
    req.log.error({ err }, 'streaming query failed');
    send('error', { code: 'query_failed', message: err instanceof Error ? err.message : 'Query failed' });
  } finally {
    res.end();
  }
}
