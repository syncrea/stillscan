import { fail, succeed, type Result } from '@stillscan/core';
import * as ort from 'onnxruntime-web/wasm';

type LoadCode = 'model-load-failed' | 'aborted';

/** Text of anything that was thrown, for a developer's log. */
export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** How a file got here. */
export interface Download {
  readonly milliseconds: number;
  /** Of the file itself. */
  readonly bytes: number;
  /**
   * What went over the network: less than `bytes` when it was compressed, 0
   * when it came out of the cache. Left out when the browser does not tell,
   * as for a file of another host.
   */
  readonly transferred?: number;
}

export interface DownloadedFile {
  readonly data: Uint8Array;
  readonly download: Download;
}

/** A file of another host shows a size of 0 everywhere, unless that host allows more. */
const transferredFor = (url: string): number | undefined => {
  const entry = performance.getEntriesByName(url, 'resource').at(-1) as
    PerformanceResourceTiming | undefined;
  return entry && entry.encodedBodySize > 0 ? entry.transferSize : undefined;
};

/** Loads a file completely, from this URL only. */
export const fetchBytes = async (
  url: string,
  signal?: AbortSignal,
): Promise<Result<DownloadedFile, LoadCode>> => {
  const start = performance.now();
  try {
    const response = await fetch(url, { signal });
    if (response.ok) {
      const data = new Uint8Array(await response.arrayBuffer());
      const transferred = transferredFor(url);
      return succeed({
        data,
        download: {
          milliseconds: performance.now() - start,
          bytes: data.length,
          ...(transferred !== undefined && { transferred }),
        },
      });
    }
    return fail('model-load-failed', `${url}: HTTP ${response.status}`);
  } catch (error) {
    return signal?.aborted
      ? fail('aborted')
      : fail('model-load-failed', `${url}: ${describeError(error)}`);
  }
};

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

/** The one ONNX Runtime of this worker. Its settings are global, so it is only set up once. */
let runtime: Promise<Result<Download, LoadCode>> | undefined;

const setUpRuntime = async (
  wasmUrl: string,
): Promise<Result<Download, LoadCode>> => {
  const file = await fetchBytes(wasmUrl);
  if (!file.success) {
    return file;
  }
  // Checked here, because ONNX Runtime can never be started again after it
  // failed once, and a server's error page is the most likely failure.
  if (!WASM_MAGIC.every((byte, i) => file.value.data[i] === byte)) {
    return fail('model-load-failed', `${wasmUrl}: not a WASM file`);
  }
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  // With the binary in hand ONNX Runtime has nothing left to look up, so it
  // cannot guess a URL of its own.
  ort.env.wasm.wasmBinary = file.value.data;
  return succeed(file.value.download);
};

/**
 * Loads the ONNX Runtime unless it is there already; later calls ignore the
 * URL. A failed attempt can be repeated.
 */
export const loadRuntime = async (
  wasmUrl: string,
): Promise<Result<Download, LoadCode>> => {
  runtime ??= setUpRuntime(wasmUrl);
  const attempt = runtime;
  const result = await attempt;
  if (!result.success && runtime === attempt) {
    runtime = undefined;
  }
  return result;
};

export interface StartedSession {
  readonly session: ort.InferenceSession;
  /** Milliseconds the browser took to compile the runtime. 0 when it ran already. */
  readonly compile: number;
}

/**
 * Starts a model on one WASM thread. Throws when it is not a valid model.
 *
 * The runtime compiles itself in here and does not say how long it took, so
 * the browser's function is watched meanwhile. Nothing else in this worker
 * uses it.
 */
export const createSession = async (
  model: Uint8Array,
): Promise<StartedSession> => {
  const { instantiate } = WebAssembly;
  let compile = 0;
  WebAssembly.instantiate = (async (
    ...args: Parameters<typeof instantiate>
  ) => {
    const start = performance.now();
    const instance = await instantiate(...args);
    compile += performance.now() - start;
    return instance;
  }) as typeof instantiate;
  try {
    const session = await ort.InferenceSession.create(model, {
      executionProviders: ['wasm'],
      // Errors only: warnings about how it runs the model help no app.
      logSeverityLevel: 3,
    });
    return { session, compile };
  } finally {
    WebAssembly.instantiate = instantiate;
    // The runtime has started and does not need its 15 MB file any more.
    ort.env.wasm.wasmBinary = undefined;
  }
};
