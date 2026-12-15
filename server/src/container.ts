import type { Config } from './config.js';
import { createEmbedder, type Embedder } from './ai/embeddings.js';
import { createLlmClient, type LlmClient } from './ai/llm.js';
import { ChunksRepo } from './db/chunksRepo.js';
import { openDatabase, type Db } from './db/database.js';
import { ItemsRepo } from './db/itemsRepo.js';
import { JobsRepo } from './db/jobsRepo.js';
import { QueriesRepo } from './db/queriesRepo.js';
import { IngestPipeline } from './ingest/pipeline.js';
import { IngestService } from './ingest/ingestService.js';
import { IngestWorker } from './jobs/worker.js';
import type { Logger } from './logger.js';
import { AnswerService } from './rag/answerService.js';
import { Retriever } from './rag/retriever.js';
import { VectorIndex } from './rag/vectorIndex.js';

export interface Services {
  config: Config;
  log: Logger;
  db: Db;
  items: ItemsRepo;
  chunks: ChunksRepo;
  jobs: JobsRepo;
  queries: QueriesRepo;
  embedder: Embedder;
  llm: LlmClient | null;
  index: VectorIndex;
  retriever: Retriever;
  worker: IngestWorker;
  ingest: IngestService;
  answers: AnswerService;
  close(): Promise<void>;
}

/** Hooks for tests: swap the embedder or LLM, or use an in-memory database. */
export interface ServiceOverrides {
  dataDir?: string | ':memory:';
  embedder?: Embedder;
  llm?: LlmClient | null;
}

/** Wires every dependency by hand. Small enough that a DI framework would only add noise. */
export function createServices(config: Config, log: Logger, overrides: ServiceOverrides = {}): Services {
  const db = openDatabase(overrides.dataDir ?? config.DATA_DIR);
  const items = new ItemsRepo(db);
  const chunks = new ChunksRepo(db);
  const jobs = new JobsRepo(db);
  const queries = new QueriesRepo(db);
  const embedder = overrides.embedder ?? createEmbedder(config, log);
  const llm = overrides.llm !== undefined ? overrides.llm : createLlmClient(config);

  const index = new VectorIndex();
  for (const v of chunks.allVectors(embedder.modelId)) index.add(v.chunkId, v.itemId, v.vector);
  const stale = chunks.countStale(embedder.modelId);
  if (stale > 0) {
    log.warn({ stale, model: embedder.modelId }, 'some chunks were embedded with a different model; reindex those items');
  }

  const pipeline = new IngestPipeline({
    items,
    chunks,
    embedder,
    index,
    chunking: { size: config.CHUNK_SIZE, overlap: config.CHUNK_OVERLAP },
    fetch: { timeoutMs: config.FETCH_TIMEOUT_MS, maxBytes: config.FETCH_MAX_BYTES, allowPrivate: config.ALLOW_PRIVATE_URLS },
    log: log.child({ component: 'ingest' }),
  });
  const worker = new IngestWorker(jobs, items, pipeline, config.WORKER_CONCURRENCY, log.child({ component: 'worker' }));
  const ingest = new IngestService(items, jobs, index, worker, config.JOB_MAX_ATTEMPTS);
  const retriever = new Retriever(embedder, index, chunks, config.KEYWORD_WEIGHT);
  const answers = new AnswerService(retriever, llm, queries, config.MIN_SIMILARITY, log.child({ component: 'rag' }));

  return {
    config,
    log,
    db,
    items,
    chunks,
    jobs,
    queries,
    embedder,
    llm,
    index,
    retriever,
    worker,
    ingest,
    answers,
    async close() {
      await worker.stop();
      db.close();
    },
  };
}
