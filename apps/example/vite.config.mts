import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/example',
  // The packages from source, so a change shows without building them.
  resolve: { conditions: ['@syncrea/source', ...defaultClientConditions] },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
  server: { port: 5190, strictPort: true },
});
