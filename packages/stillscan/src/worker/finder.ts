import {
  createPlaneReader,
  fail,
  mapQuad,
  quadFromSize,
  shrinkPlanes,
  succeed,
  type Detection,
  type ErrorCode,
  type Frame,
  type ModelDefinition,
  type Quad,
  type Result,
  type Size,
  type StageContext,
  type Stages,
} from '@stillscan/core';
import {
  createDetector,
  type Detector,
  type LoadTimings,
} from '@stillscan/detection/worker';
import { createPageSignature, type PageSignature } from '@stillscan/session';
import {
  measureBrightness,
  padPicture,
  shrinkFrame,
  smallSize,
  toFrame,
  type SmallPicture,
} from './small-picture';
import { clock } from './clock';

/**
 * Room that is made up around a picture before the model sees it, as a share
 * of the small copy's long side. Models are weak near the edge. On 200
 * simulated photos our own model found 99.5 % of the pages with an IoU above
 * 0.9 instead of 82 %, and 98 instead of 82 % where the picture ended close to
 * the page. DocAligner needs it as much: 98.5 instead of 79.5 %, and 97.5
 * instead of 59.5 %, with as many false finds.
 */
const ROOM_AROUND = 0.15;

export interface LiveDetection {
  readonly detection: Detection;
  readonly pictureSize: Size;
  /** Mean brightness inside the page. */
  readonly brightness?: number;
  /** Mean brightness of the whole picture. */
  readonly pictureBrightness?: number;
  readonly signature?: PageSignature;
  /** That of what is now where the page was before, at the `known` corners. */
  readonly signatureThere?: PageSignature;
  /** When it began, by `clock`. */
  readonly start: number;
  readonly milliseconds: number;
}

type Answer<T> = Promise<Result<T, ErrorCode>>;

export const scaleQuad = (quad: Quad, from: Size, to: Size): Quad =>
  mapQuad(quad, ({ x, y }) => ({
    x: (x * to.width) / from.width,
    y: (y * to.height) / from.height,
  }));

/**
 * What the worker does that finds pages. It is the only one that loads the
 * model, which keeps its thread busy for 50 to 400 ms at a time.
 *
 * @param replaced - The app's own stage, if there is one.
 * @param onLoading - Hears how much of the model is here, see `DetectorOptions`.
 */
export const createFinder = (
  replaced: () => Stages['detect'] | undefined,
  onLoading: (share: number | undefined) => void,
  // The handlers' types are what the page's side is typed with.
  // eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
) => {
  const readPlanes = createPlaneReader();
  let detector: Detector | undefined;

  /** Finds the page in a small copy, in its pixels. */
  const search = async (
    small: SmallPicture,
    context: StageContext,
  ): Answer<Detection> => {
    if (!detector) {
      return fail('detection-failed', 'no model is loaded');
    }
    const by = Math.round(Math.max(small.width, small.height) * ROOM_AROUND);
    const found = await detector.detect(
      { frame: toFrame(padPicture(small, by)) },
      context,
    );
    if (!found.success || !found.value.found) {
      return found;
    }
    const { quad, confidence } = found.value;
    return succeed({
      found: true,
      confidence,
      quad: mapQuad(quad, ({ x, y }) => ({ x: x - by, y: y - by })),
    });
  };

  /** Finds the page in a live frame, and what else the session wants to know about it. */
  const look = async (
    frame: Frame,
    known: Quad | undefined,
    context: StageContext,
  ): Answer<Omit<LiveDetection, 'start' | 'milliseconds' | 'pictureSize'>> => {
    const planes = await readPlanes(frame, {
      x: 0,
      y: 0,
      width: frame.width,
      height: frame.height,
    });
    const small = planes
      ? shrinkPlanes(planes, smallSize(frame))
      : shrinkFrame(frame);
    if (!small) {
      return fail('detection-failed', 'no 2D canvas');
    }
    const detect = replaced();
    const found = detect
      ? await detect({ frame }, context)
      : await search(small, context);
    if (!found.success) {
      return found;
    }
    const pictureBrightness = measureBrightness(small, quadFromSize(small));
    const light = pictureBrightness !== undefined && { pictureBrightness };
    if (!found.value.found) {
      return succeed({ detection: found.value, ...light });
    }
    const [inFrame, inSmall] = detect
      ? [found.value.quad, scaleQuad(found.value.quad, frame, small)]
      : [scaleQuad(found.value.quad, small, frame), found.value.quad];
    const brightness = measureBrightness(small, inSmall);
    const signature = createPageSignature(small, inSmall);
    const signatureThere =
      known && createPageSignature(small, scaleQuad(known, frame, small));
    return succeed({
      detection: { ...found.value, quad: inFrame },
      ...light,
      ...(brightness !== undefined && { brightness }),
      ...(signature && { signature }),
      ...(signatureThere && { signatureThere }),
    });
  };

  return {
    load: async (
      options: { readonly model: ModelDefinition; readonly wasmUrl: string },
      { signal }: StageContext,
    ): Answer<LoadTimings & { readonly milliseconds: number }> => {
      const start = clock();
      const loaded = await createDetector({
        ...options,
        signal,
        onProgress: onLoading,
      });
      if (!loaded.success) {
        return loaded;
      }
      await detector?.dispose();
      detector = loaded.value;
      return succeed({
        ...loaded.value.timings,
        milliseconds: clock() - start,
      });
    },

    /**
     * Looks at a live frame.
     *
     * @param known - Corners of the page whose frames are collected, in the frame's pixels.
     */
    detect: async (
      { frame, known }: { readonly frame: Frame; readonly known?: Quad },
      context: StageContext,
    ): Answer<LiveDetection> => {
      const { width, height } = frame;
      const start = clock();
      const seen = await look(frame, known, context);
      return seen.success
        ? succeed({
            ...seen.value,
            pictureSize: { width, height },
            start,
            milliseconds: clock() - start,
          })
        : seen;
    },

    /** Finds the page in the small copy of a picture that is to become a page, in that copy's pixels. */
    find: async (
      { frame }: { readonly frame: Frame },
      context: StageContext,
    ): Answer<Detection> => {
      const { content } = frame;
      return content.type === 'pixels' && content.pixels.format === 'rgba8'
        ? search(content.pixels, context)
        : fail('detection-failed', 'expected a small copy');
    },
  };
};
