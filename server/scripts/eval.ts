/**
 * Retrieval evaluation: ingests a small labelled corpus into a throw-away
 * in-memory database and measures, for vector-only, keyword-only and hybrid
 * (RRF) retrieval, how often the right document is ranked first (hit@1),
 * appears in the top 3 (hit@3), and the mean reciprocal rank (MRR).
 *
 *   npm run eval              # uses EMBEDDING_PROVIDER (default: local MiniLM)
 *   EMBEDDING_PROVIDER=hash npm run eval
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { loadConfig } from '../src/config.js';
import { createServices } from '../src/container.js';
import { buildFtsQuery } from '../src/rag/retriever.js';

interface EvalData {
  documents: { id: string; title: string; content: string }[];
  questions: { q: string; expect: string }[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(fs.readFileSync(path.join(here, 'eval-data.json'), 'utf8')) as EvalData;

const config = loadConfig({ ...process.env, SERVE_WEB: 'false', LLM_API_KEY: '' });
const s = createServices(config, pino({ level: 'warn' }), { dataDir: ':memory:', llm: null });
s.worker.start();

const docOf = new Map<string, string>();
for (const d of data.documents) {
  const item = s.ingest.create({ type: 'note', title: d.title, content: d.content, tags: [] });
  docOf.set(item.id, d.id);
}
await s.worker.idle();

const K = 5;

async function rankings(question: string) {
  const [qv] = await s.embedder.embed([question], 'query');
  const vector = s.index.search(qv!, K).map((h) => docOf.get(h.itemId)!);
  const fts = buildFtsQuery(question);
  const keywordIds = fts ? s.chunks.keywordSearch(fts, K).map((h) => h.chunkId) : [];
  const keywordChunks = s.chunks.getMany(keywordIds);
  const keyword = keywordIds.map((id) => docOf.get(keywordChunks.get(id)!.itemId)!);
  const hybrid = (await s.retriever.retrieve(question, { topK: K })).chunks.map((c) => docOf.get(c.itemId)!);
  return { vector, keyword, hybrid };
}

type Mode = 'vector' | 'keyword' | 'hybrid';
const totals: Record<Mode, { hit1: number; hit3: number; rr: number }> = {
  vector: { hit1: 0, hit3: 0, rr: 0 },
  keyword: { hit1: 0, hit3: 0, rr: 0 },
  hybrid: { hit1: 0, hit3: 0, rr: 0 },
};
const misses: string[] = [];

for (const { q, expect } of data.questions) {
  const r = await rankings(q);
  for (const mode of Object.keys(totals) as Mode[]) {
    const rank = r[mode].indexOf(expect) + 1;
    if (rank === 1) totals[mode].hit1++;
    if (rank >= 1 && rank <= 3) totals[mode].hit3++;
    if (rank >= 1) totals[mode].rr += 1 / rank;
    if (mode === 'hybrid' && rank !== 1) misses.push(`  "${q}" → expected ${expect}, got [${r.hybrid.slice(0, 3).join(', ')}]`);
  }
}

const n = data.questions.length;
const pct = (x: number) => `${((x / n) * 100).toFixed(0)}%`.padStart(5);
console.log(`\nRetrieval eval · ${data.documents.length} docs · ${n} questions · embedder ${s.embedder.modelId}\n`);
console.log('mode      hit@1  hit@3   MRR');
for (const [mode, t] of Object.entries(totals)) {
  console.log(`${mode.padEnd(8)} ${pct(t.hit1)}  ${pct(t.hit3)}  ${(t.rr / n).toFixed(3)}`);
}
if (misses.length) console.log(`\nHybrid misses at rank 1:\n${misses.join('\n')}`);
await s.close();
