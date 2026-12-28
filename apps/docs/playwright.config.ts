import { defineConfig, devices } from '@playwright/test';

const port = 4331;

/** Smoke tests against the built site (`pnpm nx run docs:e2e` builds it first). */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? 'github' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    {
      // Safari's engine, for the page that friends open on an iPhone. On Linux
      // it has no camera, so it only shows how the page copes without one.
      name: 'iphone',
      use: { ...devices['iPhone 14'] },
      testMatch: 'phone-test-problems.spec.ts',
    },
  ],
  webServer: {
    command: 'node e2e/serve.mjs',
    url: `http://127.0.0.1:${port}/`,
    env: { PORT: String(port) },
    reuseExistingServer: !process.env['CI'],
  },
});
