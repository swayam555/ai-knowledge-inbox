import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests against the real server (real SQLite, real local embeddings),
 * in two configurations: no LLM key (extractive answers) and an LLM (a local mock
 * speaking the OpenAI streaming protocol).
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'extractive', use: { baseURL: 'http://127.0.0.1:4300' } },
    { name: 'llm', use: { baseURL: 'http://127.0.0.1:4301' } },
  ],
  webServer: [
    { command: 'node e2e/mock-llm.mjs', port: 4799, reuseExistingServer: false },
    { command: 'node e2e/start-server.mjs 4300 extractive', url: 'http://127.0.0.1:4300/health', timeout: 120_000, reuseExistingServer: false },
    { command: 'node e2e/start-server.mjs 4301 llm', url: 'http://127.0.0.1:4301/health', timeout: 120_000, reuseExistingServer: false },
  ],
});
