import { playwright } from '@vitest/browser-playwright';
import type { ViteUserConfig } from 'vitest/config';
import { inlineWorker } from './packages/runtime/build/inline-worker-plugin.mjs';

/**
 * Settings of a package's `vitest.browser.config.mts`: runs
 * `src/**\/*.browser.test.ts` in headless Chromium and WebKit. WebKit stands
 * in for iOS Safari; it is not the same thing (no camera, other GPU).
 */
export const browserTests = (name: string, root: string): ViteUserConfig => ({
  root,
  // For every package, because a test may load the SDK from source.
  plugins: [inlineWorker()],
  cacheDir: `../../node_modules/.vite/packages/${name}-browser`,
  test: {
    name: `${name}-browser`,
    watch: false,
    globals: true,
    include: ['src/**/*.browser.test.ts'],
    reporters: ['default'],
    testTimeout: 30_000,
    // Drawing simulated pictures takes several times as long on CI machines.
    hookTimeout: 180_000,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: [{ browser: 'chromium' }, { browser: 'webkit' }],
    },
  },
});
