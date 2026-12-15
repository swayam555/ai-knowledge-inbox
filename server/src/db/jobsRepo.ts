import { nowIso, transaction, type Db } from './database.js';

export interface Job {
  id: number;
  itemId: string;
  attempts: number;
  maxAttempts: number;
}

/**
 * A tiny durable job queue on top of SQLite. Jobs survive restarts: anything left
 * "running" when the process died is put back in the queue on boot.
 */
export class JobsRepo {
  constructor(private readonly db: Db) {}

  enqueue(itemId: string, maxAttempts: number): number {
    const ts = nowIso();
    return Number(
      this.db
        .prepare(
          `INSERT INTO jobs (item_id, status, attempts, max_attempts, run_after, created_at, updated_at)
           VALUES (?, 'queued', 0, ?, ?, ?, ?)`,
        )
        .run(itemId, maxAttempts, ts, ts, ts).lastInsertRowid,
    );
  }

  /** Atomically takes the oldest runnable job, or returns null. */
  claimNext(): Job | null {
    return transaction(this.db, () => {
      const row = this.db
        .prepare(
          `SELECT id, item_id, attempts, max_attempts FROM jobs
           WHERE status = 'queued' AND run_after <= ? ORDER BY run_after, id LIMIT 1`,
        )
        .get(nowIso()) as { id: number; item_id: string; attempts: number; max_attempts: number } | undefined;
      if (!row) return null;
      this.db
        .prepare("UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?")
        .run(nowIso(), row.id);
      return { id: row.id, itemId: row.item_id, attempts: row.attempts + 1, maxAttempts: row.max_attempts };
    });
  }

  complete(id: number): void {
    this.db.prepare("UPDATE jobs SET status = 'done', last_error = NULL, updated_at = ? WHERE id = ?").run(nowIso(), id);
  }

  retryLater(id: number, error: string, delayMs: number): void {
    const runAfter = new Date(Date.now() + delayMs).toISOString();
    this.db
      .prepare("UPDATE jobs SET status = 'queued', last_error = ?, run_after = ?, updated_at = ? WHERE id = ?")
      .run(error, runAfter, nowIso(), id);
  }

  fail(id: number, error: string): void {
    this.db.prepare("UPDATE jobs SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?").run(error, nowIso(), id);
  }

  /** Crash recovery: jobs that were mid-flight when the process stopped. */
  requeueRunning(): number {
    return Number(
      this.db.prepare("UPDATE jobs SET status = 'queued', updated_at = ? WHERE status = 'running'").run(nowIso()).changes,
    );
  }

  /** Seconds until the next queued job is due, or null if the queue is empty. */
  nextDueInMs(): number | null {
    const row = this.db.prepare("SELECT MIN(run_after) AS t FROM jobs WHERE status = 'queued'").get() as { t: string | null };
    return row.t ? Math.max(0, Date.parse(row.t) - Date.now()) : null;
  }

  counts(): Record<string, number> {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all() as unknown as {
      status: string;
      n: number;
    }[];
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  }
}
