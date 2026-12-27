import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests against a real production build and a throwaway database.
 * They use the Chrome already on this computer. Set PW_CHANNEL="" to use the
 * browser that `npx playwright install chromium` downloads instead.
 */
const PORT = 4340;
const url = `http://127.0.0.1:${PORT}`;
const channel = process.env['PW_CHANNEL'] ?? 'chrome';
const env = {
  DATABASE_URL: process.env['TEST_DATABASE_URL'] ?? 'postgres://localhost:5432/hayag_test',
  STORAGE_DIR: path.resolve('.e2e/storage'),
  RESEARCH_DIR: path.resolve('tests/fixtures/research'),
  FEATURED_CASE: 'halimbawa-test-bridge',
  SITE_URL: url,
  HOST: '127.0.0.1',
  PORT: String(PORT),
  APP_SECRET: 'only-for-the-automated-tests-0123456789',
  NODE_ENV: 'production',
  OPEN_SIGNUP: 'true',
};

export default defineConfig({
  testDir: 'tests/e2e',
  // Tests share one database, so they run one after another.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: [['list']],
  use: { baseURL: url, trace: 'retain-on-failure', reducedMotion: 'reduce', ...(channel ? { channel } : {}) },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } }],
  webServer: {
    command: 'npx tsx tests/e2e/prepare.ts && npx astro build --outDir .e2e/dist && node .e2e/dist/server/entry.mjs',
    url: `${url}/robots.txt`,
    env,
    timeout: 240_000,
    reuseExistingServer: !!process.env['E2E_REUSE'],
  },
});
