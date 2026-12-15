import type { ItemsRepo } from '../db/itemsRepo.js';
import type { JobsRepo, Job } from '../db/jobsRepo.js';
import { IngestError } from '../http/errors.js';
import type { Logger } from '../logger.js';
import type { IngestPipeline } from '../ingest/pipeline.js';

const IDLE_POLL_MS = 5_000;
const BASE_BACKOFF_MS = 2_000;
/** Hard ceiling for one attempt, so a hung network call can never leave an item stuck in "processing". */
const JOB_TIMEOUT_MS = 120_000;

/**
 * In-process worker for the SQLite job queue.
 *
 * - `wake()` is called right after an enqueue so new items start immediately;
 *   a slow poll covers delayed retries.
 * - Retryable failures (timeouts, 5xx, embedding hiccups) back off exponentially
 *   (2 s, 4 s, 8 s...) up to the job's max attempts; permanent ones fail at once.
 * - On boot, jobs left "running" by a crash are re-queued.
 */
export class IngestWorker {
  private active = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    private readonly jobs: JobsRepo,
    private readonly items: ItemsRepo,
    private readonly pipeline: IngestPipeline,
    private readonly concurrency: number,
    private readonly log: Logger,
  ) {}

  start(): void {
    const recovered = this.jobs.requeueRunning();
    if (recovered > 0) this.log.warn({ recovered }, 're-queued jobs interrupted by a restart');
    this.wake();
  }

  wake(): void {
    if (this.stopped) return;
    while (this.active < this.concurrency) {
      const job = this.jobs.claimNext();
      if (!job) break;
      this.active++;
      const run = this.run(job).finally(() => {
        this.active--;
        this.inflight.delete(run);
        this.wake();
      });
      this.inflight.add(run);
    }
    this.schedule();
  }

  /** Stops taking new jobs and waits for running ones to finish. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await Promise.allSettled([...this.inflight]);
  }

  /** Resolves once nothing is queued or running (used by tests and the eval script). */
  async idle(timeoutMs = 120_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.active > 0 || this.jobs.nextDueInMs() !== null) {
      if (Date.now() > deadline) throw new Error('Ingest queue did not drain in time');
      await new Promise((r) => setTimeout(r, 25));
      this.wake();
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.stopped) return;
    const due = this.jobs.nextDueInMs();
    const delay = due === null ? IDLE_POLL_MS : Math.min(Math.max(due, 50), IDLE_POLL_MS);
    this.timer = setTimeout(() => this.wake(), delay);
    this.timer.unref();
  }

  private async run(job: Job): Promise<void> {
    const log = this.log.child({ jobId: job.id, itemId: job.itemId, attempt: job.attempts });
    try {
      await withTimeout(this.pipeline.process(job.itemId), JOB_TIMEOUT_MS);
      this.jobs.complete(job.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const retryable = err instanceof IngestError ? err.retryable : true;
      if (retryable && job.attempts < job.maxAttempts) {
        const delay = BASE_BACKOFF_MS * 2 ** (job.attempts - 1);
        log.warn({ err: message, retryInMs: delay }, 'ingest attempt failed, will retry');
        this.jobs.retryLater(job.id, message, delay);
        this.items.setStatus(job.itemId, 'pending', `Attempt ${job.attempts} failed: ${message}. Retrying…`);
      } else {
        log.error({ err: message }, 'ingest failed');
        this.jobs.fail(job.id, message);
        if (this.items.get(job.itemId)) this.items.setStatus(job.itemId, 'failed', message);
      }
    }
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new IngestError(`Ingestion took longer than ${ms / 1000} s`, true)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
