import mdx from '@astrojs/mdx';
import { defineConfig } from 'astro/config';

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  site: 'https://stillscan.syncrea.ch',
  output: 'static',
  build: { format: 'directory' },
  integrations: [mdx()],
  devToolbar: { enabled: false },
});
