import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FailingLlm, FakeLlm, html, ingestAndWait, makeTestApp, startSite } from './helpers.js';
import type { Services } from '../src/container.js';

let ctx: ReturnType<typeof makeTestApp>;
const opened: Services[] = [];
const fresh = (opts: Parameters<typeof makeTestApp>[0] = {}) => {
  ctx = makeTestApp(opts);
  opened.push(ctx.services);
  return ctx;
};
afterEach(async () => {
  while (opened.length) await opened.pop()!.close();
});

const NOTE_GOA = 'Team offsite: we fly to Goa on March 14. The budget per person is 25000 rupees and hotels are booked.';
const NOTE_PG = 'Postgres VACUUM reclaims storage occupied by dead tuples. Autovacuum usually runs it automatically.';

describe('POST /ingest', () => {
  it('accepts a note with 202, then indexes it asynchronously', async () => {
    const { api, services } = fresh();
    const res = await api.post('/ingest').send({ type: 'note', content: NOTE_GOA, tags: ['Work', 'travel', 'work'] });
    expect(res.status).toBe(202);
    expect(res.headers.location).toBe(`/items/${res.body.item.id}`);
    expect(res.body.item).toMatchObject({ sourceType: 'note', status: 'pending', tags: ['work', 'travel'] });
    expect(res.body.item.title).toMatch(/^Team offsite/);
    expect(res.body.item).not.toHaveProperty('contentHash');

    await services.worker.idle();
    const detail = await api.get(`/items/${res.body.item.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.item).toMatchObject({ status: 'ready', chunkCount: 1, rawContent: NOTE_GOA });
    expect(detail.body.chunks).toHaveLength(1);
  });

  it('rejects duplicates with 409 and points at the existing item', async () => {
    const { api } = fresh();
    const first = await api.post('/ingest').send({ type: 'note', content: NOTE_PG });
    const again = await api.post('/ingest').send({ type: 'note', content: `  ${NOTE_PG.toUpperCase()}  ` });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'duplicate', details: { itemId: first.body.item.id } });

    await api.post('/ingest').send({ type: 'url', url: 'https://Example.com/page/?utm_source=x#top' });
    const dupUrl = await api.post('/ingest').send({ type: 'url', url: 'https://example.com/page' });
    expect(dupUrl.status).toBe(409);
  });

  it.each([
    [{}, 'type'],
    [{ type: 'note', content: '   ' }, 'content'],
    [{ type: 'url', url: 'ftp://example.com/file' }, 'url'],
    [{ type: 'url', url: 'not a url' }, 'url'],
    [{ type: 'note', content: 'x', tags: ['bad<tag>'] }, 'tags.0'],
  ])('validates %j with a 400 that names the field', async (body, field) => {
    const { api } = fresh();
    const res = await api.post('/ingest').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_failed');
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(field);
    expect(res.body.error.requestId).toBeTruthy();
  });

  it('returns 400 for malformed JSON', async () => {
    const { api } = fresh();
    const res = await api.post('/ingest').set('content-type', 'application/json').send('{"type":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_json');
  });
});

describe('URL ingestion', () => {
  let site: Awaited<ReturnType<typeof startSite>>;
  let boomHits = 0;
  beforeAll(async () => {
    site = await startSite({
      '/sourdough': (res) =>
        res
          .writeHead(200, { 'content-type': 'text/html' })
          .end(html('Sourdough basics', ['A sourdough starter is flour and water fermented by wild yeast. '.repeat(5), 'Feed the starter every day at room temperature.'])),
      '/empty': (res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<html><body><div id="root"></div></body></html>'),
      '/flaky': (res) => {
        boomHits++;
        res.writeHead(503).end();
      },
    });
  });
  afterAll(() => site.close());

  it('fetches, extracts and titles the page server-side', async () => {
    const { api, services } = fresh();
    const item = await ingestAndWait(services, api, { type: 'url', url: `${site.base}/sourdough` });
    expect(item).toMatchObject({ status: 'ready', title: 'Sourdough basics' });
    const answer = await api.post('/query').send({ question: 'how often should I feed the sourdough starter?' });
    expect(answer.body.sources[0].itemUrl).toBe(`${site.base}/sourdough`);
  });

  it('fails permanently (no retries) for a page with no readable text', async () => {
    const { api, services } = fresh();
    const item = await ingestAndWait(services, api, { type: 'url', url: `${site.base}/empty` });
    expect(item.status).toBe('failed');
    expect(item.error).toMatch(/no readable text/);
  });

  it('retries transient errors with backoff, then fails and can be re-indexed', async () => {
    const { api, services } = fresh();
    boomHits = 0;
    const item = await ingestAndWait(services, api, { type: 'url', url: `${site.base}/flaky` });
    expect(boomHits).toBe(2); // JOB_MAX_ATTEMPTS=2 in tests
    expect(item.status).toBe('failed');
    expect(item.error).toMatch(/HTTP 503/);

    const retry = await api.post(`/items/${item.id}/reindex`);
    expect(retry.status).toBe(202);
    expect(retry.body.item.status).toMatch(/^(pending|processing)$/); // the worker may already have picked it up
    await services.worker.idle();
    expect(boomHits).toBe(4);
  }, 30_000);
});

describe('GET /items', () => {
  it('lists newest first with filters, search, tags, paging and stats', async () => {
    const { api, services } = fresh();
    await api.post('/ingest').send({ type: 'note', content: NOTE_GOA, tags: ['work'] });
    await api.post('/ingest').send({ type: 'note', content: NOTE_PG, tags: ['db'] });
    await services.worker.idle();

    const all = await api.get('/items');
    expect(all.body.total).toBe(2);
    expect(all.body.items[0].preview).toBe(NOTE_PG);
    expect(all.body.stats).toMatchObject({ ready: 2, total: 2 });

    expect((await api.get('/items?tag=work')).body.items).toHaveLength(1);
    expect((await api.get('/items?q=autovacuum')).body.items[0].tags).toEqual(['db']);
    expect((await api.get('/items?q=100%25')).body.items).toHaveLength(0);
    expect((await api.get('/items?type=url')).body.total).toBe(0);
    expect((await api.get('/items?limit=1&offset=1')).body.items[0].preview).toBe(NOTE_GOA);
    expect((await api.get('/items?limit=500')).status).toBe(400);
    expect((await api.get('/tags')).body.tags).toEqual([
      { tag: 'db', count: 1 },
      { tag: 'work', count: 1 },
    ]);
  });

  it('updates, deletes and 404s', async () => {
    const { api, services } = fresh();
    const item = await ingestAndWait(services, api, { type: 'note', content: NOTE_PG });
    const patched = await api.patch(`/items/${item.id}`).send({ title: 'Vacuum', tags: ['db'] });
    expect(patched.body.item).toMatchObject({ title: 'Vacuum', tags: ['db'] });

    expect((await api.delete(`/items/${item.id}`)).status).toBe(204);
    expect((await api.get(`/items/${item.id}`)).status).toBe(404);
    expect((await api.delete(`/items/${item.id}`)).status).toBe(404);
    expect((await api.get('/items/not-a-uuid')).status).toBe(400);
    expect(services.index.size).toBe(0);

    // A deleted item can no longer be retrieved.
    const q = await api.post('/query').send({ question: 'what does vacuum reclaim?' });
    expect(q.body.mode).toBe('no_context');
  });
});

describe('POST /query', () => {
  it('answers from the LLM with numbered, cited sources', async () => {
    const llm = new FakeLlm('You fly to Goa on March 14 [1].');
    const { api, services } = fresh({ llm });
    await ingestAndWait(services, api, { type: 'note', content: NOTE_GOA });
    await ingestAndWait(services, api, { type: 'note', content: NOTE_PG });

    const res = await api.post('/query').send({ question: 'When do we fly to Goa for the offsite?' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ mode: 'llm', model: 'fake-llm', answer: 'You fly to Goa on March 14 [1].' });
    expect(res.body.sources[0]).toMatchObject({ ref: 1, cited: true, sourceType: 'note' });
    expect(res.body.sources[0].snippet).toContain('Goa');
    expect(res.body.sources.slice(1).every((s: { cited: boolean }) => !s.cited)).toBe(true);
    expect(llm.prompts[0]![1]!.content).toContain('[1] Team offsite');

    const history = await api.get('/queries');
    expect(history.body.queries[0]).toMatchObject({ id: res.body.id, question: 'When do we fly to Goa for the offsite?' });
    expect((await api.get(`/queries/${res.body.id}`)).body.answer).toBe(res.body.answer);
  });

  it('does not call the LLM when nothing relevant is saved', async () => {
    const llm = new FakeLlm();
    const { api, services } = fresh({ llm });
    await ingestAndWait(services, api, { type: 'note', content: NOTE_PG });
    const res = await api.post('/query').send({ question: 'What is the capital of Peru?' });
    expect(res.body).toMatchObject({ mode: 'no_context', sources: [] });
    expect(llm.prompts).toHaveLength(0);
  });

  it('can be scoped to specific items', async () => {
    const { api, services } = fresh();
    const goa = await ingestAndWait(services, api, { type: 'note', content: NOTE_GOA });
    await ingestAndWait(services, api, { type: 'note', content: NOTE_PG });
    const res = await api.post('/query').send({ question: 'postgres vacuum dead tuples', itemIds: [goa.id] });
    expect(res.body.sources.every((s: { itemId: string }) => s.itemId === goa.id)).toBe(true);
  });

  it('works without an LLM key (extractive mode)', async () => {
    const { api, services } = fresh({ llm: null });
    await ingestAndWait(services, api, { type: 'note', content: NOTE_PG });
    const res = await api.post('/query').send({ question: 'What does Postgres VACUUM reclaim?' });
    expect(res.body.mode).toBe('extractive');
    expect(res.body.answer).toContain('VACUUM reclaims storage occupied by dead tuples. [1]');
    expect(res.body.sources[0].cited).toBe(true);
  });

  it('falls back to extractive with a notice when the LLM is down', async () => {
    const { api, services } = fresh({ llm: new FailingLlm() });
    await ingestAndWait(services, api, { type: 'note', content: NOTE_PG });
    const res = await api.post('/query').send({ question: 'What does Postgres VACUUM reclaim?' });
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('extractive');
    expect(res.body.notice).toMatch(/unavailable/);
  });

  it('streams sources, tokens and a final result over SSE', async () => {
    const { api, services } = fresh({ llm: new FakeLlm('Dead tuples are reclaimed by VACUUM [1].') });
    await ingestAndWait(services, api, { type: 'note', content: NOTE_PG });
    const res = await api
      .post('/query')
      .set('accept', 'text/event-stream')
      .send({ question: 'What does VACUUM reclaim?' })
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c: Buffer) => (data += c.toString()));
        r.on('end', () => cb(null, data));
      });
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const events = (res.body as string)
      .trim()
      .split('\n\n')
      .map((block) => ({ event: block.match(/^event: (.+)$/m)![1], data: JSON.parse(block.match(/^data: (.+)$/m)![1]!) }));
    expect(events[0]!.event).toBe('sources');
    const tokens = events.filter((e) => e.event === 'token').map((e) => e.data.delta).join('');
    expect(tokens).toBe('Dead tuples are reclaimed by VACUUM [1].');
    expect(events.at(-1)).toMatchObject({ event: 'done', data: { mode: 'llm' } });
  });

  it('validates the question', async () => {
    const { api } = fresh();
    expect((await api.post('/query').send({ question: 'hi' })).status).toBe(400);
    expect((await api.post('/query').send({ question: 'valid question', topK: 99 })).status).toBe(400);
    expect((await api.post('/query').send({ question: 'valid question', itemIds: ['nope'] })).status).toBe(400);
  });
});

describe('misc', () => {
  it('reports health and configuration', async () => {
    const { api } = fresh();
    const res = await api.get('/health');
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok', embedder: 'hash:bow-256', answerMode: 'llm', llmModel: 'fake-llm' });
  });

  it('returns JSON 404s with a request id echo', async () => {
    const { api } = fresh();
    const res = await api.get('/nope').set('x-request-id', 'trace-123');
    expect(res.status).toBe(404);
    expect(res.headers['x-request-id']).toBe('trace-123');
    expect(res.body.error).toMatchObject({ code: 'route_not_found', requestId: 'trace-123' });
  });

  it('serves the same API under /api', async () => {
    const { api } = fresh();
    expect((await api.get('/api/items')).status).toBe(200);
  });

  it('resumes interrupted jobs after a restart', async () => {
    const { services } = fresh();
    const item = services.items.insert({ id: crypto.randomUUID(), sourceType: 'note', title: 't', url: null, rawContent: NOTE_PG, contentHash: 'h', tags: [] });
    const jobId = services.jobs.enqueue(item.id, 2);
    services.db.prepare("UPDATE jobs SET status = 'running' WHERE id = ?").run(jobId); // simulate a crash mid-job
    services.worker.start();
    await services.worker.idle();
    expect(services.items.get(item.id)!.status).toBe('ready');
  });
});

describe('serving the web app', () => {
  it('serves index.html for client routes even when the build lives under a dot-directory', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { createApp } = await import('../src/app.js');
    const webDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kb-')), '.hidden', 'dist');
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>ok</title>');
    const { services } = fresh();
    const request = (await import('supertest')).default;
    const api = request(createApp(services, { webDir }));
    const res = await api.get('/some/client/route').set('accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>ok</title>');
    expect((await api.get('/items')).status).toBe(200); // API routes still win
  });
});
