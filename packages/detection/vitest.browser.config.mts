import { defineConfig, mergeConfig } from 'vitest/config';
import { browserTests } from '../../vitest.browser.shared.mts';

export default defineConfig(
  mergeConfig(browserTests('detection', import.meta.dirname), {
    // Scaffold only: remove with the package's first browser test.
    test: { passWithNoTests: true },
  }),
);
