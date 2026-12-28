import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { browserTests } from '../../vitest.browser.shared.mts';

const shared = browserTests('camera', import.meta.dirname);

export default defineConfig({
  ...shared,
  test: {
    ...shared.test,
    browser: {
      ...shared.test?.browser,
      instances: [
        {
          browser: 'chromium',
          // Chromium's test pattern as two cameras, allowed without a question.
          provider: playwright({
            launchOptions: {
              args: [
                '--use-fake-ui-for-media-stream',
                '--use-fake-device-for-media-stream=device-count=2',
              ],
            },
          }),
        },
        // Has no camera on Linux: only shows that starting fails with a code.
        { browser: 'webkit' },
      ],
    },
  },
});
