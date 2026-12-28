import { fail, succeed, type Result } from '@stillscan/core';
import * as ort from 'onnxruntime-web/wasm';

type LoadCode = 'model-load-failed' | 'aborted';

/** Text of anything that was thrown, for a developer's log. */
export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Loads a file completely, from this URL only. */
export const fetchBytes = async (
  url: string,
  signal?: AbortSignal,
): Promise<Result<Uint8Array, LoadCode>> => {
  try {
    const response = await fetch(url, { signal });
    return response.ok
      ? succeed(new Uint8Array(await response.arrayBuffer()))
      : fail('model-load-failed', `${url}: HTTP ${response.status}`);
  } catch (error) {
    return signal?.aborted
      ? fail('aborted')
      : fail('model-load-failed', `${url}: ${describeError(error)}`);
  }
};

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

/** The one ONNX Runtime of this worker. Its settings are global, so it is only set up once. */
let runtime: Promise<Result<undefined, LoadCode>> | undefined;

const setUpRuntime = async (
  wasmUrl: string,
): Promise<Result<undefined, LoadCode>> => {
  const file = await fetchBytes(wasmUrl);
  if (!file.success) {
    return file;
  }
  // Checked here, because ONNX Runtime can never be started again after it
  // failed once, and a server's error page is the most likely failure.
  if (!WASM_MAGIC.every((byte, i) => file.value[i] === byte)) {
    return fail('model-load-failed', `${wasmUrl}: not a WASM file`);
  }
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  // With the binary in hand ONNX Runtime has nothing left to look up, so it
  // cannot guess a URL of its own.
  ort.env.wasm.wasmBinary = file.value;
  return succeed(undefined);
};

/**
 * Loads the ONNX Runtime unless it is there already; later calls ignore the
 * URL. A failed attempt can be repeated.
 */
export const loadRuntime = async (
  wasmUrl: string,
): Promise<Result<undefined, LoadCode>> => {
  runtime ??= setUpRuntime(wasmUrl);
  const attempt = runtime;
  const result = await attempt;
  if (!result.success && runtime === attempt) {
    runtime = undefined;
  }
  return result;
};

/** Starts a model on one WASM thread. Throws when it is not a valid model. */
export const createSession = async (
  model: Uint8Array,
): Promise<ort.InferenceSession> => {
  try {
    return await ort.InferenceSession.create(model, {
      executionProviders: ['wasm'],
      // Errors only: warnings about how it runs the model help no app.
      logSeverityLevel: 3,
    });
  } finally {
    // The runtime has started and does not need its 15 MB file any more.
    ort.env.wasm.wasmBinary = undefined;
  }
};
