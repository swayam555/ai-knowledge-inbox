import type { AnswerMode, Citation, QueryResult } from '../types.js';
import type { Db } from './database.js';

interface QueryRow {
  id: string;
  question: string;
  answer: string;
  mode: AnswerMode;
  model: string | null;
  sources: string;
  latency_ms: number;
  created_at: string;
}

const toResult = (r: QueryRow): QueryResult => ({
  id: r.id,
  question: r.question,
  answer: r.answer,
  mode: r.mode,
  model: r.model,
  sources: JSON.parse(r.sources) as Citation[],
  latencyMs: r.latency_ms,
  createdAt: r.created_at,
});

/** Question/answer history, so past answers can be reopened without another LLM call. */
export class QueriesRepo {
  constructor(private readonly db: Db) {}

  insert(q: QueryResult): void {
    this.db
      .prepare(
        `INSERT INTO queries (id, question, answer, mode, model, sources, latency_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(q.id, q.question, q.answer, q.mode, q.model, JSON.stringify(q.sources), q.latencyMs, q.createdAt);
  }

  list(limit: number): QueryResult[] {
    const rows = this.db
      .prepare('SELECT * FROM queries ORDER BY created_at DESC LIMIT ?')
      .all(limit) as unknown as QueryRow[];
    return rows.map(toResult);
  }

  get(id: string): QueryResult | null {
    const row = this.db.prepare('SELECT * FROM queries WHERE id = ?').get(id) as QueryRow | undefined;
    return row ? toResult(row) : null;
  }

  clear(): number {
    return Number(this.db.prepare('DELETE FROM queries').run().changes);
  }
}
