import basicSsl from '@vitejs/plugin-basic-ssl';
import { inlineWorker } from '@stillscan/runtime/inline-worker-plugin';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { labServer } from './server/lab-server.mts';

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/lab',
  plugins: [
    // Cameras only work on https pages.
    basicSsl({ name: 'stillscan-lab' }),
    inlineWorker(),
    labServer({
      models: join(import.meta.dirname, 'models'),
      results: join(import.meta.dirname, 'results'),
      assets: join(import.meta.dirname, 'dist/assets'),
    }),
  ],
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      input: [
        'index.html',
        'scan.html',
        'scanner.html',
        'speed.html',
        'exposure.html',
      ].map((page) => join(import.meta.dirname, page)),
    },
  },
  preview: { host: true, port: 5180, strictPort: true },
});
