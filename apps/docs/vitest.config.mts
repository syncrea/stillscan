import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/docs',
  test: {
    name: 'docs',
    watch: false,
    environment: 'node',
    // The Playwright tests in e2e/ are also named *.spec.ts.
    include: ['src/**/*.spec.ts'],
    reporters: ['default'],
  },
}));
