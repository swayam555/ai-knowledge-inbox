// Starts the real API (serving the built web app) on a fresh data directory.
// Usage: node e2e/start-server.mjs <port> <llm|extractive>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [port, mode] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = path.join(root, '.e2e-data', mode);
fs.rmSync(dataDir, { recursive: true, force: true });

const env = {
  ...process.env,
  PORT: port,
  DATA_DIR: dataDir,
  ALLOW_PRIVATE_URLS: 'true', // the test pages are served from 127.0.0.1
  LOG_LEVEL: 'warn',
  JOB_MAX_ATTEMPTS: '1',
  LLM_API_KEY: mode === 'llm' ? 'test-key' : '',
  LLM_BASE_URL: 'http://127.0.0.1:4799/v1',
  LLM_MODEL: 'mock-gpt',
};
const child = spawn(path.join(root, 'node_modules', '.bin', 'tsx'), [path.join(root, 'server', 'src', 'index.ts')], {
  cwd: path.join(root, 'server'),
  env,
  stdio: 'inherit',
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
