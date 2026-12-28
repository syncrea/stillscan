/**
 * Stands in for the part of `@syncrea/stillscan` that is not merged yet, so
 * that the samples can be checked. Delete this file as soon as the package
 * exports `createScanner` (`src/lib/pending-sdk.spec.ts` then fails): without
 * it the samples compile against the real thing, and what no longer fits shows
 * up as a type error.
 */
import type {
  Enhancement,
  ModelDefinition,
  Quad,
  Result,
  Scanner,
  Size,
} from '@syncrea/stillscan';

declare module '@syncrea/stillscan' {
  interface Stages {
    readonly detect: (
      input: { readonly frame: Frame },
      context: { readonly signal: AbortSignal },
    ) => Promise<
      Result<
        | {
            readonly found: true;
            readonly quad: Quad;
            readonly confidence: number;
          }
        | { readonly found: false },
        'detection-failed' | 'aborted' | 'out-of-memory'
      >
    >;
  }

  interface Frame extends Size {
    readonly timestamp: number;
  }

  interface ScannerOptions {
    readonly model: ModelDefinition;
    readonly wasmUrl?: string | URL;
    readonly workerUrl?: string | URL;
    readonly camera?: {
      readonly idealSize?: Size;
      readonly minShortSide?: number;
    };
    readonly capture?: {
      readonly strategy?: 'stacked' | 'sharpest';
      readonly noiseTarget?: number;
      readonly timeLimit?: number;
      readonly minStacked?: number;
      readonly memoryLimit?: number;
    };
    readonly enhancement?: Enhancement;
    readonly isAutoCaptureEnabled?: boolean;
    readonly stages?: Partial<Stages>;
  }

  const createScanner: (options: ScannerOptions) => Scanner;
}
