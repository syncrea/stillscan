import { rolldown } from 'rolldown';

const SUFFIX = '?inline-worker';

/**
 * Turns `import source from './x.worker.ts?inline-worker'` into the text of
 * the bundled worker. Works in tsdown, Rolldown, Vite and Vitest.
 *
 * @returns {import('rolldown').Plugin & { enforce: 'pre' }}
 */
// The type is in the JSDoc and the .d.mts; this is JavaScript because tsdown
// and Vite load it with plain Node.
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export const inlineWorker = () => ({
  name: 'stillscan:inline-worker',
  // Vite would otherwise treat the file as a normal module first.
  enforce: 'pre',
  async resolveId(id, importer) {
    if (!id.endsWith(SUFFIX)) {
      return null;
    }
    const entry = await this.resolve(id.slice(0, -SUFFIX.length), importer);
    return entry && `${entry.id}${SUFFIX}`;
  },
  async load(id) {
    if (!id.endsWith(SUFFIX)) {
      return null;
    }
    const bundle = await rolldown({
      input: id.slice(0, -SUFFIX.length),
      platform: 'browser',
      resolve: { conditionNames: ['@syncrea/source', 'import', 'default'] },
    });
    try {
      const { output } = await bundle.generate({
        format: 'esm',
        minify: true,
        // A blob has no neighbours to load further files from.
        codeSplitting: false,
      });
      for (const file of await bundle.watchFiles) {
        this.addWatchFile(file);
      }
      return {
        code: `export default ${JSON.stringify(output[0].code)};`,
        moduleType: 'js',
      };
    } finally {
      await bundle.close();
    }
  },
});
