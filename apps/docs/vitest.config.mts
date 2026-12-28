import { fileURLToPath } from 'node:url';
import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/docs',
  resolve: {
    alias: [
      // The SDK needs a build and a browser. What runs here only uses its geometry.
      {
        find: /^@syncrea\/stillscan$/,
        replacement: fileURLToPath(
          new URL('../../packages/core/src/index.ts', import.meta.url),
        ),
      },
    ],
  },
  // The packages from source, so the tests need no build.
  ssr: {
    resolve: { conditions: ['@syncrea/source', ...defaultServerConditions] },
  },
  test: {
    name: 'docs',
    watch: false,
    environment: 'node',
    // The Playwright tests in e2e/ are also named *.spec.ts.
    include: ['src/**/*.spec.ts'],
    reporters: ['default'],
  },
}));
