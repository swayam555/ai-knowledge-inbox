import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createServices } from './container.js';
import { createLogger } from './logger.js';

const config = loadConfig();
const log = createLogger(config.LOG_LEVEL);
const services = createServices(config, log);

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = config.SERVE_WEB ? path.resolve(here, '..', '..', 'web', 'dist') : undefined;
const app = createApp(services, { webDir });

services.worker.start();
// Download/load the local embedding model in the background so the first request is fast.
const warm = (services.embedder as { warmUp?: () => Promise<unknown> }).warmUp;
warm?.call(services.embedder).catch((err: unknown) => log.error({ err }, 'embedding model failed to load'));

const server = app.listen(config.PORT, config.HOST, () => {
  log.info(
    {
      url: `http://${config.HOST}:${config.PORT}`,
      embedder: services.embedder.modelId,
      answerMode: services.answers.mode,
      llmModel: services.llm?.model ?? null,
      indexedChunks: services.index.size,
    },
    'knowledge inbox API listening',
  );
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, 'shutting down');
  server.close();
  server.closeAllConnections();
  await services.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
