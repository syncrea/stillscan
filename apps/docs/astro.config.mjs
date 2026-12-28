import mdx from '@astrojs/mdx';
import { defineConfig } from 'astro/config';

import { deskTheme } from './src/styles/shiki-theme.mjs';

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  site: 'https://stillscan.syncrea.ch',
  output: 'static',
  build: { format: 'directory' },
  integrations: [mdx()],
  markdown: { shikiConfig: { theme: deskTheme } },
  devToolbar: { enabled: false },
  vite: {
    // Keep fonts as cacheable files instead of base64 inside the CSS.
    build: { assetsInlineLimit: 0 },
  },
});
