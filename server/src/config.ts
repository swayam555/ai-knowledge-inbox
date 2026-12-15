import path from 'node:path';
import { z } from 'zod';

/**
 * All runtime configuration lives here and is validated once at boot.
 * Anything not set falls back to a default that works offline on a laptop.
 */
const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('127.0.0.1'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATA_DIR: z.string().default(path.resolve(process.cwd(), '..', 'data')),
  CORS_ORIGIN: z.string().optional(),
  SERVE_WEB: bool.default(true),

  // Embeddings: "local" runs all-MiniLM-L6-v2 in-process, "openai" calls any
  // OpenAI-compatible /embeddings endpoint, "hash" is a deterministic offline stub for tests.
  EMBEDDING_PROVIDER: z.enum(['local', 'openai', 'hash']).default('local'),
  EMBEDDING_MODEL: z.string().optional(),
  EMBEDDING_BASE_URL: z.string().url().optional(),
  EMBEDDING_API_KEY: z.string().optional(),
  MODEL_CACHE_DIR: z.string().default(path.resolve(process.cwd(), '..', '.model-cache')),

  // LLM: any OpenAI-compatible chat endpoint (OpenAI, Groq, Together, Ollama, LM Studio...).
  // Without a key the app answers in "extractive" mode: it quotes the best sentences instead.
  LLM_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().default('gpt-4o-mini'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),

  // Retrieval knobs.
  CHUNK_SIZE: z.coerce.number().int().min(200).max(4000).default(900),
  CHUNK_OVERLAP: z.coerce.number().int().min(0).max(1000).default(150),
  TOP_K: z.coerce.number().int().min(1).max(20).default(5),
  MIN_SIMILARITY: z.coerce.number().min(-1).max(1).default(0.2),
  KEYWORD_WEIGHT: z.coerce.number().min(0).max(2).default(0.7),

  // Ingestion.
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  FETCH_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  FETCH_MAX_BYTES: z.coerce.number().int().positive().default(3_000_000),
  ALLOW_PRIVATE_URLS: bool.default(false),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Treat empty strings in .env as "unset" so `LLM_API_KEY=` does not count as a key.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  if (parsed.data.CHUNK_OVERLAP >= parsed.data.CHUNK_SIZE) {
    throw new Error('Invalid configuration: CHUNK_OVERLAP must be smaller than CHUNK_SIZE');
  }
  return parsed.data;
}
