import { defineConfig, mergeConfig } from 'vitest/config';
import { browserTests } from '../../vitest.browser.shared.mts';
import { inlineWorker } from './build/inline-worker-plugin.mjs';

export default defineConfig(
  mergeConfig(browserTests('runtime', import.meta.dirname), {
    plugins: [inlineWorker()],
  }),
);
