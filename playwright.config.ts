// Playwright e2e config. Starts the Facet server (3601) and Vite (5601) with a fresh data dir per run.
// Set FACET_E2E_PROD=1 to run against the production build served by the server alone on 3601.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Workers re-evaluate this file; the env var makes them share the main process' dir.
const dataDir = (process.env.FACET_E2E_DIR ??= mkdtempSync(join(tmpdir(), 'facet-e2e-')));
const prod = process.env.FACET_E2E_PROD === '1';
const webPort = prod ? 3601 : 5601;

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${webPort}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: 'npx tsx server/src/index.ts',
      url: 'http://localhost:3601/api/health',
      env: { PORT: '3601', FACET_DATA_DIR: dataDir, LOG_LEVEL: 'warn', FACET_E2E: '1' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    ...(prod
      ? []
      : [
          {
            command: 'npx vite web --port 5601 --strictPort',
            url: 'http://localhost:5601/',
            env: { FACET_SERVER: 'http://localhost:3601' },
            reuseExistingServer: false,
            timeout: 60_000,
          },
        ]),
  ],
});
