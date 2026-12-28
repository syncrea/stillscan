import { inlineWorker } from '@stillscan/runtime/inline-worker-plugin';
import { defineConfig, mergeConfig } from 'vitest/config';
import { browserTests } from '../../vitest.browser.shared.mts';

export default defineConfig(
  mergeConfig(browserTests('detection', import.meta.dirname), {
    plugins: [inlineWorker()],
  }),
);
