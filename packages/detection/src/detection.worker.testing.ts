/** Test helper: the detector in a worker, the way the SDK runs it. */
import {
  fail,
  succeed,
  type Detection,
  type ErrorCode,
  type Frame,
  type ModelDefinition,
  type Result,
  type StageContext,
} from '@stillscan/core';
import { serveOperations } from '@stillscan/runtime';
import { createDetector, type Detector } from './detector';

let detector: Detector | undefined;

const handlers = {
  load: async (
    options: { readonly model: ModelDefinition; readonly wasmUrl: string },
    { signal }: StageContext,
  ): Promise<Result<undefined, ErrorCode>> => {
    const loaded = await createDetector({ ...options, signal });
    if (!loaded.success) {
      return loaded;
    }
    await detector?.dispose();
    detector = loaded.value;
    return succeed(undefined);
  },
  detect: async (
    input: { readonly frame: Frame },
    context: StageContext,
  ): Promise<Result<Detection, ErrorCode>> =>
    detector
      ? detector.detect(input, context)
      : fail('detection-failed', 'nothing loaded'),
  /** Disposes while a detection runs, then detects once more. */
  disposeEarly: async (
    input: { readonly frame: Frame },
    context: StageContext,
  ): Promise<Result<readonly Result<Detection, ErrorCode>[], ErrorCode>> => {
    if (!detector) {
      return fail('detection-failed', 'nothing loaded');
    }
    const { detect, dispose } = detector;
    const first = detect(input, context);
    // Long enough for the first one to be past its preparation.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.all([dispose(), dispose()]);
    detector = undefined;
    return succeed([await first, await detect(input, context)]);
  },
  /** Every address this worker asked for. */
  requests: async (
    input: Record<string, never>,
  ): Promise<Result<readonly string[], ErrorCode>> => {
    void input;
    return succeed(
      performance.getEntriesByType('resource').map(({ name }) => name),
    );
  },
};

export type TestOperations = typeof handlers;

serveOperations(handlers);
