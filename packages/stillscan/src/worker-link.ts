/// <reference types="@stillscan/runtime/inline-worker" />
import {
  fail,
  moveFrame,
  succeed,
  type CaptureSettings,
  type EnhancementStep,
  type ErrorCode,
  type ModelDefinition,
  type Result,
  type Stages,
} from '@stillscan/core';
import { resolveModelUrl } from '@stillscan/detection';
import type { LoadTimings } from '@stillscan/detection/worker';
import {
  closeFramesIn,
  serveOperations,
  startWorker,
  type WorkerClient,
} from '@stillscan/runtime';
import { isAppleEngine, rememberGraphicsLoss } from './graphics-losses';
import {
  createPageOperations,
  type PageOperationsOptions,
} from './page-operations';
import source from './scanner.worker.ts?inline-worker';
import { defaultWasmUrl } from './wasm-url';
import { clock } from './worker/clock';
import type { ScannerOperations } from './worker/operations';
import type { StageName } from './worker/remote-stages';

/** A worker that breaks this often without anything working in between is not started again. */
const MAX_FAILURES = 3;

/**
 * The same worker file runs twice. The `finder` has the model and looks for
 * pages; the `maker` collects frames and makes pages of them.
 */
export type WorkerRole = 'finder' | 'maker';

/**
 * Whether frames are merged in this browser. Not with Apple's engine: an
 * iPhone 11 and an iPhone 13 lost the graphics context in the middle of it,
 * and with it every picture at hand. All iPhones so far had less noise in one
 * frame than merging aims for. To be taken back when merging is proven there.
 */
const mergesSafely = (): boolean => !isAppleEngine();

/** What the finder does. Everything else is the maker's. */
const FINDER_CALLS: ReadonlySet<string> = new Set<keyof ScannerOperations>([
  'load',
  'detect',
  'find',
]);

/** Calls that show that a worker is well. Loading works again and again in one that breaks on every frame. */
const PROOFS: ReadonlySet<string> = new Set<keyof ScannerOperations>([
  'detect',
  'capture',
]);

export interface WorkerLinkOptions extends Omit<
  PageOperationsOptions,
  'findPage'
> {
  readonly model: ModelDefinition;
  readonly wasmUrl?: string | URL;
  readonly workerUrl?: string | URL;
  readonly capture: Partial<CaptureSettings>;
  /** Whether a worker that starts now has to get by with less memory. */
  readonly isMemoryLow: () => boolean;
  readonly isSlowPhone: () => boolean;
  readonly mergesSparingly: () => boolean;
  /** A worker broke. The next call starts a new one, without what the old one held. The other one goes on. */
  readonly onBroken: (role: WorkerRole, detail: string | undefined) => void;
  readonly onModelLoaded: (
    timings: LoadTimings & { readonly milliseconds: number },
  ) => void;
}

/** The page's connection to its workers. Each starts with the first call it is needed for, and again after it broke. */
export interface WorkerLink {
  readonly call: WorkerClient<ScannerOperations>['call'];
  /** Loads the detector unless the finder has it. A failed attempt can be repeated. */
  readonly loadDetector: () => Promise<Result<undefined>>;
  /** Allows new attempts after too many failures. */
  readonly forgetFailures: () => void;
  /** Gets the maker ready, so that the first page does not wait for it. */
  readonly prepareMaker: (steps: readonly EnhancementStep[]) => Promise<void>;
  readonly close: () => void;
}

interface Running {
  readonly client: WorkerClient<ScannerOperations>;
  /** Frees what the page keeps for this worker. */
  readonly end: () => void;
}

/** One of the two workers. */
interface Station {
  readonly call: WorkerLink['call'];
  /** The running worker, or a new one. */
  readonly connection: () => Promise<Result<Running>>;
  readonly forgetFailures: () => void;
  readonly close: () => void;
}

/** How long a picture that is taken waits for the model, in milliseconds. After that it stays whole. */
const FINDER_PATIENCE = 15_000;

const toPageUrl = (url: string | URL): string =>
  new URL(url, document.baseURI).href;

const createStation = (
  {
    workerUrl,
    capture,
    isMemoryLow,
    isSlowPhone,
    mergesSparingly,
    ...pageOptions
  }: Pick<
    WorkerLinkOptions,
    'workerUrl' | 'capture' | 'isMemoryLow' | 'isSlowPhone' | 'mergesSparingly'
  > &
    PageOperationsOptions,
  onBroken: (detail: string | undefined) => void,
): Station => {
  let current: Promise<Result<Running>> | undefined;
  let failures = 0;
  let isClosed = false;

  const start = async (): Promise<Result<Running>> => {
    const started = await startWorker<ScannerOperations>({
      source,
      ...(workerUrl !== undefined && { workerUrl: toPageUrl(workerUrl) }),
    });
    if (!started.success) {
      return started;
    }
    const client = started.value;
    if (isClosed) {
      client.close();
      return fail('aborted');
    }
    const { port1, port2 } = new MessageChannel();
    const page = createPageOperations(pageOptions);
    serveOperations(page.handlers, port1);
    port1.start();
    const end = (): void => {
      client.close();
      port1.close();
      page.dispose();
    };
    const replaced = (Object.keys(pageOptions.stages) as StageName[]).filter(
      (name) => (pageOptions.stages as Partial<Stages>)[name] !== undefined,
    );
    const connected = await client.call('connect', {
      port: port2,
      replaced,
      capture,
      now: clock(),
      isMemoryLow: isMemoryLow(),
      isSlowPhone: isSlowPhone(),
      mergesSparingly: mergesSparingly(),
      mayMergeFrames: mergesSafely(),
    });
    if (!connected.success) {
      end();
      return connected;
    }
    return succeed({ client, end });
  };

  const markBroken = (
    attempt: typeof current,
    detail: string | undefined,
  ): void => {
    // Every open call hears of the same failure; the first one counts it.
    if (!isClosed && current === attempt) {
      current = undefined;
      failures++;
      onBroken(detail);
    }
  };

  const connection = async (): Promise<Result<Running>> => {
    if (isClosed) {
      return fail('aborted', 'the scanner was disposed');
    }
    if (!current && failures >= MAX_FAILURES) {
      return fail('worker-failed', 'the worker broke too often');
    }
    current ??= start();
    const attempt = current;
    const result = await attempt;
    if (isClosed) {
      return fail('aborted', 'the scanner was disposed');
    }
    if (!result.success) {
      markBroken(attempt, result.error.detail);
    }
    return result;
  };

  return {
    connection,
    call: async (name, input, options = {}) => {
      const connected = await connection();
      if (!connected.success) {
        if (!options.keepFrames) {
          closeFramesIn(input);
        }
        return connected as never;
      }
      const attempt = current;
      const result = (await connected.value.client.call(
        name,
        input,
        options,
      )) as Result<unknown, ErrorCode>;
      if (result.success) {
        if (PROOFS.has(name)) {
          failures = 0;
        }
      } else if (result.error.code === 'worker-failed') {
        connected.value.end();
        markBroken(attempt, result.error.detail);
      }
      return result as never;
    },
    forgetFailures: () => {
      failures = 0;
    },
    close: () => {
      isClosed = true;
      void current?.then((result) => {
        if (result.success) {
          result.value.end();
        }
      });
      current = undefined;
    },
  };
};

export const createWorkerLink = ({
  model,
  wasmUrl,
  onBroken,
  onModelLoaded,
  onTrouble,
  ...options
}: WorkerLinkOptions): WorkerLink => {
  /** Which finder has the model, or is loading it. */
  let detector:
    | { readonly owner: Running; readonly loaded: Promise<Result<undefined>> }
    | undefined;
  /** Which maker is ready for its first page. */
  let prepared: Running | undefined;
  /** Aborted when the scanner is disposed, so that nothing goes on loading. */
  const closing = new AbortController();

  const stationFor = (role: WorkerRole): Station =>
    createStation(
      {
        ...options,
        onTrouble: (trouble) => {
          if (trouble.type === 'graphics-lost') {
            rememberGraphicsLoss();
          }
          onTrouble(trouble);
        },
        findPage: async ({ frame }, { signal }) => {
          // Without a model there is nothing to ask, and nothing to start a worker for.
          // One that is still loading is waited for, but nobody waits for ever.
          const loaded = await Promise.race([
            detector?.loaded,
            new Promise<undefined>((resolve) =>
              setTimeout(resolve, FINDER_PATIENCE),
            ),
          ]);
          return loaded?.success
            ? finder.call('find', { frame: moveFrame(frame) }, { signal })
            : fail('detection-failed', 'no model is loaded');
        },
      },
      (detail) => {
        if (role === 'finder') {
          detector = undefined;
        }
        onBroken(role, detail);
      },
    );
  const finder = stationFor('finder');
  const maker = stationFor('maker');

  const load = async (): Promise<Result<undefined>> => {
    const loaded = await finder.call(
      'load',
      {
        model: resolveModelUrl(model, document.baseURI),
        wasmUrl: toPageUrl(wasmUrl ?? defaultWasmUrl()),
      },
      { signal: closing.signal },
    );
    if (!loaded.success) {
      detector = undefined;
      return loaded as Result<undefined>;
    }
    onModelLoaded(loaded.value);
    return succeed(undefined);
  };

  return {
    call: (name, ...rest) =>
      (FINDER_CALLS.has(name) ? finder : maker).call(name, ...rest),
    loadDetector: async () => {
      if (options.stages.detect) {
        return succeed(undefined);
      }
      const connected = await finder.connection();
      if (!connected.success) {
        return connected;
      }
      if (detector?.owner !== connected.value) {
        detector = { owner: connected.value, loaded: load() };
      }
      return detector.loaded;
    },
    prepareMaker: async (steps) => {
      const connected = await maker.connection();
      if (connected.success && connected.value !== prepared) {
        prepared = connected.value;
        await maker.call('prepare', { steps }, { signal: closing.signal });
      }
    },
    forgetFailures: () => {
      finder.forgetFailures();
      maker.forgetFailures();
    },
    close: () => {
      closing.abort();
      finder.close();
      maker.close();
    },
  };
};
