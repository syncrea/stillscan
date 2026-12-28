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

/** How far a download is. */
export interface DownloadProgress {
  readonly received: number;
  /** Left out when nobody knows. */
  readonly total?: number;
}

export interface FetchOptions {
  readonly signal?: AbortSignal;
  /** Size of the file, if it is known beforehand. */
  readonly byteSize?: number;
  readonly onProgress?: (progress: DownloadProgress) => void;
}

/** Without a single byte for this long, a download counts as failed, in milliseconds. Trying again then helps more than waiting. */
const STALL_TIME = 20_000;

/**
 * How much is coming, uncompressed. A compressed response gives its compressed
 * size, and one from another host may be compressed without saying so.
 */
const expectedSize = (
  { headers, type }: Response,
  byteSize: number | undefined,
): number | undefined => {
  const length = Number(headers.get('content-length'));
  return (
    byteSize ??
    (type === 'basic' && !headers.has('content-encoding') && length > 0
      ? length
      : undefined)
  );
};

/** Aborts when nothing has arrived for a while, or together with another signal. */
const createStallWatch = (
  outer: AbortSignal | undefined,
): {
  readonly signal: AbortSignal;
  readonly isStalled: () => boolean;
  /** Something arrived. */
  readonly restart: () => void;
  readonly end: () => void;
} => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isStalled = false;
  const abort = (): void => controller.abort();
  const restart = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      isStalled = true;
      abort();
    }, STALL_TIME);
  };
  outer?.addEventListener('abort', abort, { once: true });
  if (outer?.aborted) {
    abort();
  }
  restart();
  return {
    signal: controller.signal,
    isStalled: () => isStalled,
    restart,
    end: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', abort);
    },
  };
};

const readBody = async (
  response: Response,
  onBytes: (received: number) => void,
): Promise<Uint8Array> => {
  const reader = response.body?.getReader();
  if (!reader) {
    return new Uint8Array(await response.arrayBuffer());
  }
  const parts: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    parts.push(value);
    received += value.length;
    onBytes(received);
  }
  const data = new Uint8Array(received);
  let offset = 0;
  parts.forEach((part) => {
    data.set(part, offset);
    offset += part.length;
  });
  return data;
};

/** Loads a file completely, from this URL only. Gives up when it stalls. */
export const fetchBytes = async (
  url: string,
  { signal, byteSize, onProgress }: FetchOptions = {},
): Promise<Result<DownloadedFile, LoadCode>> => {
  const start = performance.now();
  const watch = createStallWatch(signal);
  try {
    const response = await fetch(url, { signal: watch.signal });
    if (!response.ok) {
      return fail('model-load-failed', `${url}: HTTP ${response.status}`);
    }
    const total = expectedSize(response, byteSize);
    const data = await readBody(response, (received) => {
      watch.restart();
      onProgress?.({
        received,
        // Another file than expected: better no progress than a wrong one.
        ...(total !== undefined && received <= total && { total }),
      });
    });
    onProgress?.({ received: data.length, total: data.length });
    const transferred = transferredFor(url);
    return succeed({
      data,
      download: {
        milliseconds: performance.now() - start,
        bytes: data.length,
        ...(transferred !== undefined && { transferred }),
      },
    });
  } catch (error) {
    if (signal?.aborted) {
      return fail('aborted');
    }
    return fail(
      'model-load-failed',
      watch.isStalled()
        ? `${url}: nothing arrived for ${STALL_TIME / 1000} s`
        : `${url}: ${describeError(error)}`,
    );
  } finally {
    watch.end();
  }
};

/**
 * Size of `ort-wasm-simd-threaded.wasm` in the version of onnxruntime-web that
 * belongs to this package. A test compares it.
 */
export const WASM_BYTES = 14_848_852;

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

/** The one ONNX Runtime of this worker. Its settings are global, so it is only set up once. */
let runtime: Promise<Result<Download, LoadCode>> | undefined;

/** How far the runtime's file is, and who wants to know. An attempt may join a download that is under way. */
let runtimeProgress: DownloadProgress = { received: 0, total: WASM_BYTES };
let onRuntimeProgress: FetchOptions['onProgress'];

const setUpRuntime = async (
  wasmUrl: string,
): Promise<Result<Download, LoadCode>> => {
  const file = await fetchBytes(wasmUrl, {
    byteSize: WASM_BYTES,
    onProgress: (progress) => {
      runtimeProgress = progress;
      onRuntimeProgress?.(progress);
    },
  });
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
  onProgress?: FetchOptions['onProgress'],
): Promise<Result<Download, LoadCode>> => {
  onRuntimeProgress = onProgress;
  if (runtime) {
    onProgress?.(runtimeProgress);
  }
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
