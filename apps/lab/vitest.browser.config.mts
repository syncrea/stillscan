import { defaultClientConditions } from 'vite';
import { defineConfig, mergeConfig } from 'vitest/config';
import { browserTests } from '../../vitest.browser.shared.mts';

export default defineConfig(
  mergeConfig(browserTests('lab', import.meta.dirname), {
    // The published packages from source, so that the tests need no build.
    resolve: { conditions: ['@syncrea/source', ...defaultClientConditions] },
    // Used by the worker only, so Vite finds it late and would reload the tests.
    optimizeDeps: { include: ['onnxruntime-web/wasm'] },
  }),
);
