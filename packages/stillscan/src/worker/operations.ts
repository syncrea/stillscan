import {
  fail,
  frameArea,
  mapQuad,
  moveFrame,
  quadFromSize,
  succeed,
  type CaptureOrigin,
  type CaptureSettings,
  type Detection,
  type EnhancementStep,
  type ErrorCode,
  type ExportOptions,
  type Frame,
  type ModelDefinition,
  type PageProportions,
  type Quad,
  type Result,
  type Size,
  type StageContext,
  type Stages,
} from '@stillscan/core';
import {
  createDetector,
  refineQuad,
  type Detector,
} from '@stillscan/detection/worker';
import {
  breathe,
  createAlignStage,
  createCollector,
  createFuseStage,
  createScoreStage,
  type Collector,
} from '@stillscan/fusion';
import { createGraphicsProvider } from '@stillscan/graphics';
import {
  createEnhanceStage,
  createExporter,
  createRectifyStage,
} from '@stillscan/imaging';
import { connect, type WorkerClient } from '@stillscan/runtime';
import { createPageSignature, type PageSignature } from '@stillscan/session';
import type { CaptureStep, PictureTimings } from '../options';
import type { PageOperations } from '../page-operations';
import {
  createRemoteStages,
  type RemoteStages,
  type StageName,
} from './remote-stages';
import { chooseCorners } from './corners';
import {
  measureBrightness,
  padPicture,
  shrinkFrame,
  toFrame,
  type SmallPicture,
} from './small-picture';

/**
 * Room that is made up around a picture before the model sees it, as a share
 * of the small copy's long side. The model is weak near the edge. On 200
 * simulated photos it found 98.5 % of the pages with an IoU above 0.9 instead
 * of 79.5 %, and 97.5 instead of 59.5 % where the picture ended close to the
 * page, with as many false finds.
 */
const ROOM_AROUND = 0.15;

export interface LiveDetection {
  readonly detection: Detection;
  readonly pictureSize: Size;
  readonly brightness?: number;
  readonly signature?: PageSignature;
  readonly milliseconds: number;
}

/** What it takes to make a page from a picture. */
interface PageRecipe {
  readonly steps: readonly EnhancementStep[];
  readonly focalLength?: number;
}

/** The two pictures that are made from a source. They belong to the receiver. */
export interface PageImages {
  readonly straightened: Frame;
  readonly image: Frame;
  readonly proportions: PageProportions;
  readonly timings: PictureTimings;
}

/** A finished page with all its pictures, which belong to the receiver. */
export interface FinishedPicture extends PageImages {
  readonly source: Frame;
  /** In the source's pixels. */
  readonly quad: Quad;
  readonly isDetected: boolean;
}

/** Steps that are remembered. A page that stays in view for minutes must not fill the memory. */
const MAX_TIMELINE = 500;

type Answer<T> = Promise<Result<T, ErrorCode>>;

const timed = async <T>(
  work: () => Promise<T>,
): Promise<readonly [value: T, milliseconds: number]> => {
  const start = performance.now();
  const value = await work();
  return [value, performance.now() - start];
};

/** A phone may take the GPU away at any time. The next attempt gets a new context. */
const withSecondChance = async <T>(work: () => Answer<T>): Answer<T> => {
  const first = await work();
  return !first.success && first.error.code === 'graphics-lost'
    ? work()
    : first;
};

const scaleQuad = (quad: Quad, from: Size, to: Size): Quad =>
  mapQuad(quad, ({ x, y }) => ({
    x: (x * to.width) / from.width,
    y: (y * to.height) / from.height,
  }));

/** Everything the scanner's worker can do. One worker has one set. */
// The handlers' types are what the page's side is typed with.
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export const createOperations = () => {
  const graphics = createGraphicsProvider();
  const exportPicture = createExporter(graphics);
  let detector: Detector | undefined;
  let page: WorkerClient<PageOperations> | undefined;
  let remote: RemoteStages | undefined;
  let stages: Omit<Stages, 'detect'> & Partial<Pick<Stages, 'detect'>> = {
    score: createScoreStage(),
    align: createAlignStage(),
    fuse: createFuseStage(graphics),
    rectify: createRectifyStage(graphics),
    enhance: createEnhanceStage(graphics),
  };
  let captureSettings: Partial<CaptureSettings> = {};

  /** Frames of the page in view. After it was finished it stays here, so that late frames are dropped. */
  let collection:
    | { readonly id: number; readonly collector: Collector; framesSeen: number }
    | undefined;

  /** What was done since the collection began, by `performance.now()`. */
  let timeline: readonly CaptureStep[] = [];

  /** Does a step and remembers how long it took. */
  const note = async <T>(
    step: CaptureStep['step'],
    work: () => Promise<T>,
    describe?: (value: T) => Pick<CaptureStep, 'sharpness'>,
  ): Promise<T> => {
    const start = performance.now();
    const value = await work();
    timeline = [
      ...timeline.slice(1 - MAX_TIMELINE),
      {
        step,
        start,
        duration: performance.now() - start,
        ...describe?.(value),
      },
    ];
    return value;
  };

  /** The stages a collection needs, with every call remembered. */
  const notedStages = ({
    score,
    align,
    fuse,
  }: typeof stages): Pick<Stages, 'score' | 'align' | 'fuse'> => ({
    score: (input, context) =>
      note(
        'score',
        () => score(input, context),
        (scored) =>
          scored.success ? { sharpness: scored.value.sharpness } : {},
      ),
    align: (input, context) => note('align', () => align(input, context)),
    fuse: async (input, context) => {
      const opened = await note('open', () => fuse(input, context));
      if (!opened.success) {
        return opened;
      }
      const { add, read, close } = opened.value;
      return succeed({
        add: (addition, inner) => note('merge', () => add(addition, inner)),
        read: (inner) => note('read', () => read(inner)),
        close,
      });
    },
  });

  const endCollection = (): void => {
    collection?.collector.discard();
    remote?.release();
  };

  const collectorFor = (id: number): NonNullable<typeof collection> => {
    if (collection?.id !== id) {
      endCollection();
      timeline = [];
      const created = {
        id,
        framesSeen: 0,
        collector: createCollector({
          stages: notedStages(stages),
          settings: captureSettings,
          onState: ({ progress }) =>
            void page?.call('progress', { collectionId: id, progress }),
          onProblem: (problem) => void page?.call('problem', problem),
        }),
      };
      collection = created;
      return created;
    }
    return collection;
  };

  /** Finds the page with the model, on the small copy, or with the app's own stage, on the frame itself. */
  const detectPage = async (
    frame: Frame,
    small: SmallPicture,
    context: StageContext,
  ): Answer<Detection> => {
    if (stages.detect) {
      return stages.detect({ frame }, context);
    }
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
      quad: scaleQuad(
        mapQuad(quad, ({ x, y }) => ({ x: x - by, y: y - by })),
        small,
        frame,
      ),
    });
  };

  /** Finds the page in a live frame, and what else the session wants to know about it. */
  const look = async (
    frame: Frame,
    context: StageContext,
  ): Answer<Omit<LiveDetection, 'milliseconds' | 'pictureSize'>> => {
    const small = shrinkFrame(frame);
    if (!small) {
      return fail('detection-failed', 'no 2D canvas');
    }
    const found = await detectPage(frame, small, context);
    if (!found.success) {
      return found;
    }
    const detection = found.value;
    if (!detection.found) {
      return succeed({ detection });
    }
    const quad = scaleQuad(detection.quad, frame, small);
    const brightness = measureBrightness(small, quad);
    const signature = createPageSignature(small, quad);
    return succeed({
      detection,
      ...(brightness !== undefined && { brightness }),
      ...(signature && { signature }),
    });
  };

  /** Where the page is in a picture that is to become a page. Nothing when there is none. */
  const findCorners = async (
    source: Frame,
    expected: Quad | undefined,
    context: StageContext,
  ): Promise<Quad | undefined> => {
    const small = shrinkFrame(source);
    if (!small) {
      return expected;
    }
    const seen = await detectPage(source, small, context);
    const found =
      seen.success && seen.value.found ? seen.value.quad : undefined;
    const quad = found && expected ? chooseCorners(found, expected) : found;
    if (found && quad !== found) {
      void page?.call('problem', {
        step: 'corners',
        detail: `corrected ${JSON.stringify(found)} to ${JSON.stringify(quad)}`,
      });
    }
    const chosen = quad ?? expected;
    // An app that finds the page itself gets exactly its corners.
    return chosen && !stages.detect
      ? scaleQuad(
          refineQuad(small, scaleQuad(chosen, source, small)),
          small,
          source,
        )
      : chosen;
  };

  const enhance = (
    frame: Frame,
    steps: readonly EnhancementStep[],
    frameCount: number,
    context: StageContext,
  ): Answer<Frame> =>
    withSecondChance(() =>
      stages.enhance({ frame, steps, frameCount }, context),
    );

  /** Straightens and enhances a borrowed source. */
  const makePage = async (
    source: Frame,
    quad: Quad,
    proportions: PageProportions | undefined,
    { steps, focalLength }: PageRecipe,
    frameCount: number,
    context: StageContext,
  ): Answer<PageImages> => {
    const [rectified, rectifyTime] = await timed(() =>
      withSecondChance(() =>
        stages.rectify(
          {
            frame: source,
            quad,
            ...(proportions && { proportions }),
            ...(focalLength !== undefined && { focalLength }),
          },
          context,
        ),
      ),
    );
    if (!rectified.success) {
      return rectified;
    }
    const straightened = rectified.value.frame;
    // Detection and new frames may go first.
    await breathe();
    const [image, enhanceTime] = await timed(() =>
      enhance(straightened, steps, frameCount, context),
    );
    if (!image.success) {
      straightened.close();
      return image;
    }
    return succeed({
      straightened,
      image: image.value,
      proportions: rectified.value.proportions,
      timings: { rectify: rectifyTime, enhance: enhanceTime },
    });
  };

  /**
   * Turns a picture into a page. The page is looked for in this very picture,
   * because the hand moved since the last look at the live one, and then the
   * corners move onto the paper's edges. Without `expected` nothing tells a
   * wrong corner from a right one: the first detection counts.
   *
   * @param source - Taken over: it is in the result, or closed.
   * @param expected - Where the page was last seen, in the source's pixels.
   */
  const finishPicture = async (
    source: Frame,
    expected: Quad | undefined,
    recipe: PageRecipe,
    frameCount: number,
    context: StageContext,
  ): Answer<FinishedPicture> => {
    try {
      const canDetect = stages.detect !== undefined || detector !== undefined;
      const [quad, detect] = await timed(async () =>
        canDetect ? await findCorners(source, expected, context) : expected,
      );
      await breathe();
      const made = await makePage(
        source,
        quad ?? quadFromSize(source),
        // The whole picture keeps its shape: there is no page to measure.
        quad
          ? undefined
          : { aspectRatio: source.width / source.height, format: 'custom' },
        recipe,
        frameCount,
        context,
      );
      if (!made.success) {
        source.close();
        return made;
      }
      return succeed({
        ...made.value,
        source,
        quad: quad ?? quadFromSize(source),
        isDetected: quad !== undefined,
        timings: { ...(canDetect && { detect }), ...made.value.timings },
      });
    } catch (error) {
      source.close();
      throw error;
    }
  };

  return {
    /** Has to be the first call. */
    connect: async ({
      port,
      replaced,
      capture,
    }: {
      readonly port: MessagePort;
      readonly replaced: readonly StageName[];
      readonly capture: Partial<CaptureSettings>;
    }): Answer<undefined> => {
      const { client } = connect<PageOperations>(port, () => port.close());
      port.start();
      page = client;
      remote = createRemoteStages(client, replaced);
      stages = { ...stages, ...remote.stages };
      captureSettings = capture;
      return succeed(undefined);
    },

    load: async (
      options: { readonly model: ModelDefinition; readonly wasmUrl: string },
      { signal }: StageContext,
    ): Answer<{ readonly milliseconds: number }> => {
      const [loaded, milliseconds] = await timed(() =>
        createDetector({ ...options, signal }),
      );
      if (!loaded.success) {
        return loaded;
      }
      await detector?.dispose();
      detector = loaded.value;
      return succeed({ milliseconds });
    },

    /** Looks at a live frame. */
    detect: async (
      { frame }: { readonly frame: Frame },
      context: StageContext,
    ): Answer<LiveDetection> => {
      const { width, height } = frame;
      const [seen, milliseconds] = await timed(() =>
        note('detect', () => look(frame, context)),
      );
      return seen.success
        ? succeed({
            ...seen.value,
            pictureSize: { width, height },
            milliseconds,
          })
        : seen;
    },

    /** Gives a live frame to a collection, which starts with its first frame. Answers when the frame was looked at. */
    collect: async ({
      collectionId,
      frame,
      quad,
    }: {
      readonly collectionId: number;
      readonly frame: Frame;
      readonly quad?: Quad;
    }): Answer<undefined> => {
      const target = collectorFor(collectionId);
      target.framesSeen++;
      await note('look', () => target.collector.offer(moveFrame(frame), quad));
      return succeed(undefined);
    },

    discard: async (input: Record<string, never>): Answer<undefined> => {
      void input;
      endCollection();
      return succeed(undefined);
    },

    /** Finishes a collection, which goes on taking frames until it is good enough, and makes the page. */
    capture: async (
      input: PageRecipe & {
        readonly collectionId: number;
        /** Where the page was last seen, in the full picture's pixels. */
        readonly quad?: Quad;
      },
      context: StageContext,
    ): Answer<
      FinishedPicture & {
        readonly origin: CaptureOrigin;
        readonly framesSeen: number;
        readonly collectTime: number;
        readonly timeline: readonly CaptureStep[];
      }
    > => {
      const target = collectorFor(input.collectionId);
      const shutter = performance.now();
      const [captured, collectTime] = await timed(() =>
        target.collector.finish(context),
      );
      remote?.release();
      const steps = timeline.map((entry) => ({
        ...entry,
        start: entry.start - shutter,
      }));
      if (!captured.success) {
        return captured;
      }
      // From here on the phone may move, and live frames would only take time from the page.
      void page?.call('taken', { collectionId: input.collectionId });
      const { frame, origin, quad } = captured.value;
      const { x: left, y: top } = frameArea(frame);
      const finished = await finishPicture(
        frame,
        // What came with the frame itself fits better than what was seen last.
        quad ??
          (input.quad &&
            mapQuad(input.quad, ({ x, y }) => ({ x: x - left, y: y - top }))),
        input,
        origin.frameCount,
        context,
      );
      return finished.success
        ? succeed({
            ...finished.value,
            origin,
            framesSeen: target.framesSeen,
            collectTime,
            timeline: steps,
          })
        : finished;
    },

    /** Makes a page from a photo. */
    importPicture: async (
      { frame, ...recipe }: PageRecipe & { readonly frame: Frame },
      context: StageContext,
    ): Answer<FinishedPicture> =>
      finishPicture(moveFrame(frame), undefined, recipe, 1, context),

    /** Makes the page again with other corners. */
    straighten: async (
      {
        frame,
        quad,
        frameCount,
        ...recipe
      }: PageRecipe & {
        readonly frame: Frame;
        readonly quad: Quad;
        readonly frameCount: number;
      },
      context: StageContext,
    ): Answer<PageImages> =>
      makePage(frame, quad, undefined, recipe, frameCount, context),

    /** Makes another look from the straightened page. */
    enhance: async (
      {
        frame,
        steps,
        frameCount,
      }: {
        readonly frame: Frame;
        readonly steps: readonly EnhancementStep[];
        readonly frameCount: number;
      },
      context: StageContext,
    ): Answer<{ readonly image: Frame; readonly milliseconds: number }> => {
      const [image, milliseconds] = await timed(() =>
        enhance(frame, steps, frameCount, context),
      );
      return image.success
        ? succeed({ image: image.value, milliseconds })
        : image;
    },

    /** Writes a picture to a file. */
    write: (
      {
        frame,
        options,
      }: { readonly frame: Frame; readonly options: ExportOptions },
      context: StageContext,
    ): Answer<Blob> =>
      withSecondChance(() => exportPicture(frame, options, context)),
  };
};

export type ScannerOperations = ReturnType<typeof createOperations>;
