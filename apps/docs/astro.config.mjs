import mdx from '@astrojs/mdx';
import { defineConfig } from 'astro/config';

import { deskTheme } from './src/styles/shiki-theme.mjs';

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  site: 'https://stillscan.syncrea.ch',
  output: 'static',
  build: { format: 'directory' },
  // The first addresses of the two hidden pages. Friends still have them.
  redirects: { '/phone-test': '/test/', '/collect-photos': '/train/' },
  integrations: [mdx()],
  markdown: { shikiConfig: { theme: deskTheme } },
  devToolbar: { enabled: false },
  vite: {
    // Keep fonts as cacheable files instead of base64 inside the CSS.
    build: { assetsInlineLimit: 0 },
    // They find their WASM file and model next to their own file, which the
    // dev server would otherwise bundle elsewhere.
    optimizeDeps: {
      exclude: ['@syncrea/stillscan', '@syncrea/stillscan-model'],
    },
  },
});
