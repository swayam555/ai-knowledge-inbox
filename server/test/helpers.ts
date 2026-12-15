import http from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createServices, type Services } from '../src/container.js';
import { HashEmbedder } from '../src/ai/embeddings.js';
import type { CompletionRequest, LlmClient } from '../src/ai/llm.js';

export const silentLog = pino({ level: 'silent' });

/** An LLM stand-in that records prompts and replies with a canned (or computed) answer. */
export class FakeLlm implements LlmClient {
  readonly model = 'fake-llm';
  prompts: CompletionRequest['messages'][] = [];
  constructor(public reply: string | ((req: CompletionRequest) => string) = 'Answer from the sources [1].') {}

  async complete(req: CompletionRequest): Promise<string> {
    this.prompts.push(req.messages);
    const text = typeof this.reply === 'function' ? this.reply(req) : this.reply;
    if (req.onToken) for (const word of text.split(/(?<= )/)) req.onToken(word);
    return text;
  }
}

export class FailingLlm implements LlmClient {
  readonly model = 'down-llm';
  async complete(): Promise<string> {
    throw new Error('HTTP 503 from provider');
  }
}

export function makeTestApp(opts: { llm?: LlmClient | null; env?: Record<string, string> } = {}) {
  const config = loadConfig({
    EMBEDDING_PROVIDER: 'hash',
    ALLOW_PRIVATE_URLS: 'true',
    JOB_MAX_ATTEMPTS: '2',
    FETCH_TIMEOUT_MS: '2000',
    SERVE_WEB: 'false',
    ...opts.env,
  });
  const services = createServices(config, silentLog, {
    dataDir: ':memory:',
    embedder: new HashEmbedder(),
    llm: opts.llm === undefined ? new FakeLlm() : opts.llm,
  });
  services.worker.start();
  const app = createApp(services);
  return { services, app, api: request(app) };
}

export async function ingestAndWait(services: Services, api: ReturnType<typeof request>, body: object) {
  const res = await api.post('/ingest').send(body);
  if (res.status !== 202) throw new Error(`ingest failed: ${res.status} ${JSON.stringify(res.body)}`);
  await services.worker.idle();
  return (await api.get(`/items/${res.body.item.id}`)).body.item as { id: string; status: string; error: string | null; title: string };
}

/** A throwaway local web server for URL-ingestion tests. */
export async function startSite(routes: Record<string, (res: http.ServerResponse) => void>) {
  const server = http.createServer((req, res) => {
    const handler = routes[req.url ?? ''];
    if (handler) handler(res);
    else res.writeHead(404).end('not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export const html = (title: string, paragraphs: string[]) =>
  `<!doctype html><html><head><title>${title}</title></head><body><nav>Home | About | Login</nav><article><h1>${title}</h1>${paragraphs
    .map((p) => `<p>${p}</p>`)
    .join('')}</article><footer>© 2026 Example Corp</footer></body></html>`;
