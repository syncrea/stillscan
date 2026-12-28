import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/imaging',
  test: {
    name: 'imaging',
    watch: false,
    globals: true,
    environment: 'node',
    // Simulated pictures take seconds, and several times as long on CI machines.
    testTimeout: 30_000,
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    // These run in real browsers, see vitest.browser.config.mts.
    exclude: ['**/*.browser.test.ts'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: './test-output/vitest/coverage',
      provider: 'v8' as const,
    },
  },
}));
