/// <reference types="@stillscan/runtime/inline-worker" />
import {
  fail,
  succeed,
  type CaptureSettings,
  type ErrorCode,
  type ModelDefinition,
  type Result,
  type Stages,
} from '@stillscan/core';
import { resolveModelUrl } from '@stillscan/detection';
import {
  closeFramesIn,
  serveOperations,
  startWorker,
  type WorkerClient,
} from '@stillscan/runtime';
import {
  createPageOperations,
  type PageOperationsOptions,
} from './page-operations';
import source from './scanner.worker.ts?inline-worker';
import { defaultWasmUrl } from './wasm-url';
import type { ScannerOperations } from './worker/operations';
import type { StageName } from './worker/remote-stages';

/** A worker that breaks this often without anything working in between is not started again. */
const MAX_FAILURES = 3;

export interface WorkerLinkOptions extends PageOperationsOptions {
  readonly model: ModelDefinition;
  readonly wasmUrl?: string | URL;
  readonly workerUrl?: string | URL;
  readonly capture: Partial<CaptureSettings>;
  /** The worker broke. The next call starts a new one, without what the old one held. */
  readonly onBroken: (detail: string | undefined) => void;
  readonly onModelLoaded: (milliseconds: number) => void;
}

/** The page's connection to its worker, which starts with the first call and again after it broke. */
export interface WorkerLink {
  readonly call: WorkerClient<ScannerOperations>['call'];
  /** Loads the detector unless this worker has it. A failed attempt can be repeated. */
  readonly loadDetector: () => Promise<Result<undefined>>;
  /** Allows new attempts after too many failures. */
  readonly forgetFailures: () => void;
  readonly close: () => void;
}

interface Running {
  readonly client: WorkerClient<ScannerOperations>;
  /** Frees what the page keeps for this worker. */
  readonly end: () => void;
  detector?: Promise<Result<undefined>>;
}

export const createWorkerLink = ({
  model,
  wasmUrl,
  workerUrl,
  capture,
  onBroken,
  onModelLoaded,
  ...pageOptions
}: WorkerLinkOptions): WorkerLink => {
  let current: Promise<Result<Running>> | undefined;
  let failures = 0;
  let isClosed = false;
  /** Aborted when the scanner is disposed, so that nothing goes on loading. */
  const closing = new AbortController();
  const toPageUrl = (url: string | URL): string =>
    new URL(url, document.baseURI).href;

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

  const call: WorkerLink['call'] = async (name, input, options = {}) => {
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
      // Loading works again and again in a worker that breaks on every frame.
      if (name === 'detect' || name === 'capture') {
        failures = 0;
      }
    } else if (result.error.code === 'worker-failed') {
      connected.value.end();
      markBroken(attempt, result.error.detail);
    }
    return result as never;
  };

  const loadDetector = async (): Promise<Result<undefined>> => {
    if (pageOptions.stages.detect) {
      return succeed(undefined);
    }
    const connected = await connection();
    if (!connected.success) {
      return connected;
    }
    const running = connected.value;
    const load = async (): Promise<Result<undefined>> => {
      const loaded = await call(
        'load',
        {
          model: resolveModelUrl(model, document.baseURI),
          wasmUrl: toPageUrl(wasmUrl ?? defaultWasmUrl()),
        },
        { signal: closing.signal },
      );
      if (!loaded.success) {
        running.detector = undefined;
        return loaded as Result<undefined>;
      }
      onModelLoaded(loaded.value.milliseconds);
      return succeed(undefined);
    };
    running.detector ??= load();
    return running.detector;
  };

  return {
    call,
    loadDetector,
    forgetFailures: () => {
      failures = 0;
    },
    close: () => {
      isClosed = true;
      closing.abort();
      void current?.then((result) => {
        if (result.success) {
          result.value.end();
        }
      });
      current = undefined;
    },
  };
};
