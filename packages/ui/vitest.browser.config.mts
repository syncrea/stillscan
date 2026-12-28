import { defaultClientConditions } from 'vite';
import { defineConfig, mergeConfig } from 'vitest/config';
import { browserTests } from '../../vitest.browser.shared.mts';

export default defineConfig(
  mergeConfig(browserTests('ui', import.meta.dirname), {
    // The SDK from source, so that the tests need no build.
    resolve: { conditions: ['@syncrea/source', ...defaultClientConditions] },
  }),
);
