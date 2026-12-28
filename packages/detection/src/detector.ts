import {
  fail,
  succeed,
  type DetectStage,
  type Frame,
  type ModelDefinition,
  type Result,
} from '@stillscan/core';
import { fromHalfFloat } from '@stillscan/graphics';
import * as ort from 'onnxruntime-web/wasm';
import { decodeHeatmaps, type Heatmaps } from './decode';
import {
  createSession,
  describeError,
  fetchBytes,
  loadRuntime,
  WASM_BYTES,
  type Download,
  type DownloadProgress,
} from './onnx-runtime';
import { frameToInput } from './preprocess';

export interface DetectorOptions {
  /** With an absolute URL, see `resolveModelUrl`. */
  readonly model: ModelDefinition;
  /**
   * Absolute URL of `ort-wasm-simd-threaded.wasm` from exactly the version of
   * onnxruntime-web this package uses. The first detector of a worker decides.
   */
  readonly wasmUrl: string;
  /** Stops loading. */
  readonly signal?: AbortSignal;
  /**
   * How much of both files is here, 0 to 1. Nothing when their size is not
   * known. After the download, starting the model still takes a while.
   */
  readonly onProgress?: (share: number | undefined) => void;
}

/** Where the time of loading went. All times are in milliseconds. */
export interface LoadTimings {
  /** The two files load at the same time. */
  readonly modelFile: Download;
  readonly wasmFile: Download;
  /** The browser compiles the runtime. */
  readonly compile: number;
  /** The runtime reads the model. */
  readonly session: number;
  /** The first run is slow and happens before any picture. */
  readonly firstRun: number;
}

/** A loaded model. */
export interface Detector {
  readonly timings: LoadTimings;
  readonly detect: DetectStage;
  /** Frees the model once running detections are done. Later ones fail with `detection-failed`. */
  readonly dispose: () => Promise<void>;
}

interface RawOutput {
  readonly heatmaps: Heatmaps;
  readonly presence?: number;
}

/** Lets messages in, above all an abort, before the next long step. */
const nextTask = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve));

/** Adds up both downloads and tells every new percent. */
const createProgress = (
  onProgress: DetectorOptions['onProgress'],
  modelBytes: number | undefined,
): Readonly<
  Record<'model' | 'runtime', (progress: DownloadProgress) => void>
> => {
  const files: Record<'model' | 'runtime', DownloadProgress> = {
    model: {
      received: 0,
      ...(modelBytes !== undefined && { total: modelBytes }),
    },
    runtime: { received: 0, total: WASM_BYTES },
  };
  let last: number | undefined;
  const update =
    (name: keyof typeof files) =>
    (progress: DownloadProgress): void => {
      files[name] = progress;
      const { model, runtime } = files;
      const share =
        model.total === undefined || runtime.total === undefined
          ? undefined
          : Math.floor(
              (100 * (model.received + runtime.received)) /
                (model.total + runtime.total),
            ) / 100;
      if (share !== last) {
        last = share;
        onProgress?.(share);
      }
    };
  return { model: update('model'), runtime: update('runtime') };
};

/** Answers `aborted` at once, although the promise itself goes on. */
const untilAborted = <T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T | ReturnType<typeof fail<'aborted'>>> => {
  if (!signal) {
    return promise;
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => resolve(fail('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort));
    if (signal.aborted) {
      onAbort();
    }
  });
};

const toFloats = ({ data, type }: ort.Tensor): ArrayLike<number> => {
  // Browsers without Float16Array hand out the bits instead.
  if (type === 'float16' && data instanceof Uint16Array) {
    return Float32Array.from(data, fromHalfFloat);
  }
  if (type === 'float16' || type === 'float32') {
    return data as Float32Array;
  }
  throw new Error(`expected an output of floats, got ${type}`);
};

/** Fits the definition to the model that was loaded, or says in an exception what does not match. */
const bindModel = (
  session: ort.InferenceSession,
  { input, output, presence }: ModelDefinition,
): ((values: Float32Array | Uint16Array) => Promise<RawOutput>) => {
  const inputName = input.name ?? session.inputNames[0];
  const { width, height } = input;
  const shape =
    input.layout === 'nchw' ? [1, 3, height, width] : [1, height, width, 3];
  const outputName =
    output.name ??
    session.outputMetadata.find(
      (metadata) => metadata.isTensor && metadata.shape.length === 4,
    )?.name;
  if (outputName === undefined) {
    throw new Error('the model has no output with four dimensions');
  }
  const names = [outputName, ...(presence ? [presence.name] : [])];

  return async (values) => {
    const tensor =
      values instanceof Uint16Array
        ? new ort.Tensor('float16', values, shape)
        : new ort.Tensor('float32', values, shape);
    // Wrong names, types and shapes of the input are errors of the runtime.
    const results = await session.run({ [inputName]: tensor }, names);
    try {
      const heatmaps = results[outputName];
      const [batch, corners, mapHeight, mapWidth] = heatmaps.dims;
      if (heatmaps.dims.length !== 4 || batch !== 1 || corners !== 4) {
        throw new Error(
          `expected heatmaps of 1 x 4 x height x width, got ${heatmaps.dims.join(' x ')}`,
        );
      }
      const seen = presence && results[presence.name];
      if (seen && seen.size !== 1) {
        throw new Error(`expected one number in "${presence.name}"`);
      }
      return {
        heatmaps: {
          data: toFloats(heatmaps),
          width: mapWidth,
          height: mapHeight,
        },
        ...(seen && { presence: toFloats(seen)[0] }),
      };
    } finally {
      Object.values(results).forEach((result) => result.dispose());
    }
  };
};

const emptyInput = ({
  width,
  height,
  dataType,
}: ModelDefinition['input']): Float32Array | Uint16Array => {
  const length = width * height * 3;
  return dataType === 'float16'
    ? new Uint16Array(length)
    : new Float32Array(length);
};

/**
 * Loads a model and returns the stage that runs it. Belongs into a worker: one
 * detection keeps its thread busy for 50 to 150 ms.
 *
 * Requests go to `model.url` and `wasmUrl` and nowhere else. Everything that
 * goes wrong on the way, including a model that does not fit its definition,
 * is `model-load-failed`, and loading can be tried again. Only a WASM file
 * that is damaged inside needs a new worker.
 */
export const createDetector = async ({
  model,
  wasmUrl,
  signal,
  onProgress,
}: DetectorOptions): Promise<
  Result<Detector, 'model-load-failed' | 'aborted'>
> => {
  const progress = createProgress(onProgress, model.byteSize);
  const loadingRuntime = untilAborted(
    loadRuntime(wasmUrl, progress.runtime),
    signal,
  );
  const loadingFile = fetchBytes(model.url, {
    ...(signal && { signal }),
    ...(model.byteSize !== undefined && { byteSize: model.byteSize }),
    onProgress: progress.model,
  });
  // The first one that fails says so at once. The other download may go on: the next attempt can use it.
  const first = await Promise.race([loadingRuntime, loadingFile]);
  if (!first.success) {
    return signal?.aborted ? fail('aborted') : first;
  }
  const [runtime, file] = await Promise.all([loadingRuntime, loadingFile]);
  if (signal?.aborted) {
    return fail('aborted');
  }
  if (!runtime.success) {
    return runtime;
  }
  if (!file.success) {
    return file;
  }

  let session: ort.InferenceSession | undefined;
  let timings: LoadTimings;
  let run: ReturnType<typeof bindModel>;
  try {
    const start = performance.now();
    const started = await createSession(file.value.data);
    session = started.session;
    const ready = performance.now();
    run = bindModel(session, model);
    // Shows whether the shapes fit, and takes the slow first run out of the
    // way of the first frame.
    await run(emptyInput(model.input));
    timings = {
      modelFile: file.value.download,
      wasmFile: runtime.value,
      compile: started.compile,
      session: ready - start - started.compile,
      firstRun: performance.now() - ready,
    };
  } catch (error) {
    await session?.release();
    return fail('model-load-failed', `${model.url}: ${describeError(error)}`);
  }
  if (signal?.aborted) {
    await session.release();
    return fail('aborted');
  }

  const loaded = session;
  const running = new Set<Promise<unknown>>();
  let disposal: Promise<void> | undefined;

  const infer = async (
    frame: Frame,
    values: Float32Array | Uint16Array,
  ): ReturnType<DetectStage> => {
    try {
      const { heatmaps, presence } = await run(values);
      return succeed(
        decodeHeatmaps(heatmaps, {
          threshold: model.output.threshold,
          frame: { width: frame.width, height: frame.height },
          input: model.input,
          ...(model.presence &&
            presence !== undefined && {
              presence: {
                value: presence,
                threshold: model.presence.threshold,
              },
            }),
        }),
      );
    } catch (error) {
      return fail('detection-failed', describeError(error));
    }
  };

  return succeed({
    timings,
    detect: async ({ frame }, context) => {
      if (context.signal.aborted) {
        return fail('aborted');
      }
      const values = frameToInput(frame, model.input);
      if (!values) {
        return fail('detection-failed', 'no 2D canvas');
      }
      await nextTask();
      if (context.signal.aborted) {
        return fail('aborted');
      }
      if (disposal) {
        return fail('detection-failed', 'the detector was disposed');
      }
      const detection = infer(frame, values);
      running.add(detection);
      const result = await detection;
      running.delete(detection);
      return context.signal.aborted ? fail('aborted') : result;
    },
    dispose: () =>
      (disposal ??= Promise.all(running).then(() => loaded.release())),
  });
};
