import { defineConfig } from 'tsdown';

/** Bundles the internal @stillscan/* libraries into the one published SDK, as ESM. */
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'browser',
  target: 'es2022',
  tsconfig: 'tsconfig.lib.json',
  dts: { build: true },
  clean: true,
  sourcemap: true,
  outDir: 'dist',
  // Match "type": "module": .js and .d.ts instead of .mjs.
  fixedExtension: false,
  deps: { alwaysBundle: [/^@stillscan\//] },
});
