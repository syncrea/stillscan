import { createRequire } from 'node:module';
import { inlineWorker } from '@stillscan/runtime/inline-worker-plugin';
import { defineConfig, type UserConfig } from 'tsdown';

// The WASM file has to come from exactly the version that is bundled.
const wasmFile = createRequire(import.meta.url).resolve(
  'onnxruntime-web/ort-wasm-simd-threaded.wasm',
);

const shared: UserConfig = {
  format: ['esm'],
  platform: 'browser',
  target: 'es2022',
  tsconfig: 'tsconfig.lib.json',
  outDir: 'dist',
  // Match "type": "module": .js and .d.ts instead of .mjs.
  fixedExtension: false,
  deps: { alwaysBundle: [/^@stillscan\//, /^onnxruntime-web/] },
};

/** Bundles the internal @stillscan/* libraries into the one published SDK, as ESM. */
export default defineConfig([
  {
    ...shared,
    entry: ['src/index.ts'],
    dts: { build: true },
    clean: true,
    sourcemap: true,
    plugins: [inlineWorker()],
    copy: [{ from: wasmFile, to: 'dist' }],
  },
  {
    // The same worker as a file, for `workerUrl`.
    ...shared,
    entry: ['src/scanner.worker.ts'],
    dts: false,
    clean: false,
    minify: true,
  },
]);
