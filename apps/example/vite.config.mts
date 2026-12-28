import { fileURLToPath } from 'node:url';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/example',
  resolve: {
    // The components from source, so a change shows without building them.
    conditions: ['@syncrea/source', ...defaultClientConditions],
    // The SDK as built: only then its worker and its WASM file are in place.
    alias: {
      '@syncrea/stillscan': fileURLToPath(
        new URL('../../packages/stillscan/dist/index.js', import.meta.url),
      ),
    },
  },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
  server: { port: 5190, strictPort: true },
});
