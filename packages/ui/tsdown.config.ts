import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    elements: 'src/elements.ts',
    simulated: 'src/simulated/index.ts',
  },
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
});
