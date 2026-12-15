import { createHash } from 'node:crypto';
import type { Config } from '../config.js';
import type { Logger } from '../logger.js';

/**
 * Anything that turns text into unit-length vectors. Vectors are L2-normalised,
 * so cosine similarity is a plain dot product.
 */
export interface Embedder {
  /** Stored next to every chunk so a model switch can be detected. */
  readonly modelId: string;
  readonly dimensions: number;
  embed(texts: string[], kind: 'document' | 'query'): Promise<Float32Array[]>;
}

export function createEmbedder(config: Config, log: Logger): Embedder {
  switch (config.EMBEDDING_PROVIDER) {
    case 'hash':
      return new HashEmbedder();
    case 'openai':
      if (!config.EMBEDDING_API_KEY) throw new Error('EMBEDDING_PROVIDER=openai needs EMBEDDING_API_KEY');
      return new OpenAiEmbedder(
        config.EMBEDDING_BASE_URL ?? 'https://api.openai.com/v1',
        config.EMBEDDING_API_KEY,
        config.EMBEDDING_MODEL ?? 'text-embedding-3-small',
      );
    case 'local':
      return new LocalEmbedder(config.EMBEDDING_MODEL ?? 'Xenova/all-MiniLM-L6-v2', config.MODEL_CACHE_DIR, log);
  }
}

export function normalize(v: Float32Array): Float32Array {
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i]! /= norm;
  return v;
}

/**
 * Runs a sentence-transformer in-process via ONNX (transformers.js). No API key,
 * no network after the first model download (~23 MB, cached on disk).
 */
class LocalEmbedder implements Embedder {
  readonly dimensions = 384;
  readonly modelId: string;
  private extractor: Promise<(texts: string[], opts: object) => Promise<{ data: Float32Array; dims: number[] }>> | null = null;

  constructor(
    private readonly model: string,
    private readonly cacheDir: string,
    private readonly log: Logger,
  ) {
    this.modelId = `local:${model}`;
  }

  private load() {
    this.extractor ??= (async () => {
      const started = Date.now();
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = this.cacheDir;
      const fe = await pipeline('feature-extraction', this.model, { dtype: 'q8' });
      this.log.info({ model: this.model, ms: Date.now() - started }, 'embedding model loaded');
      return fe as unknown as (texts: string[], opts: object) => Promise<{ data: Float32Array; dims: number[] }>;
    })();
    // Allow a retry if the first load failed (e.g. no network for the download).
    this.extractor.catch(() => (this.extractor = null));
    return this.extractor;
  }

  /** Lets the server download/warm the model at boot instead of on the first request. */
  warmUp(): Promise<unknown> {
    return this.load();
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const fe = await this.load();
    const out: Float32Array[] = [];
    // Small batches keep peak memory flat for long documents.
    for (let i = 0; i < texts.length; i += 16) {
      const batch = texts.slice(i, i + 16);
      const res = await fe(batch, { pooling: 'mean', normalize: true });
      const dim = res.dims[1]!;
      for (let j = 0; j < batch.length; j++) out.push(Float32Array.from(res.data.subarray(j * dim, (j + 1) * dim)));
    }
    return out;
  }
}

/** Any OpenAI-compatible embeddings endpoint (OpenAI, Together, Ollama, LM Studio, ...). */
class OpenAiEmbedder implements Embedder {
  readonly modelId: string;
  dimensions = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {
    this.modelId = `openai:${model}`;
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ model: this.model, input: texts }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Embedding API returned HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as { data: { index: number; embedding: number[] }[] };
    const vectors = json.data.sort((a, b) => a.index - b.index).map((d) => normalize(Float32Array.from(d.embedding)));
    this.dimensions = vectors[0]?.length ?? 0;
    return vectors;
  }
}

/**
 * Deterministic bag-of-words hashing embedder. Not semantic, but texts that share
 * words land close together, which is enough for fast offline tests.
 */
export class HashEmbedder implements Embedder {
  readonly modelId = 'hash:bow-256';
  readonly dimensions = 256;

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => {
      const v = new Float32Array(this.dimensions);
      for (const word of t.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        if (word.length < 3) continue;
        const h = createHash('md5').update(word.replace(/s$/, '')).digest();
        v[h.readUInt16LE(0) % this.dimensions]! += 1;
      }
      return normalize(v);
    });
  }
}
