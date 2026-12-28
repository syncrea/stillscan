import type { Plugin } from 'rolldown';

/** Turns `import source from './x.worker.ts?inline-worker'` into the text of the bundled worker. */
export declare const inlineWorker: () => Plugin & { readonly enforce: 'pre' };
