import { defineConfig, mergeConfig } from 'vitest/config';
import { browserTests } from '../../vitest.browser.shared.mts';

export default defineConfig(
  mergeConfig(browserTests('stillscan', import.meta.dirname), {
    // Used by the worker only, so Vite finds it late and would reload the tests.
    optimizeDeps: { include: ['onnxruntime-web/wasm'] },
    // Each file keeps a simulated camera, a worker and the GPU busy.
    test: { fileParallelism: false },
  }),
);
