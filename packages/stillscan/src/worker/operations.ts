import {
  createFrame,
  DEFAULT_CAPTURE_SETTINGS,
  fail,
  frameArea,
  IDENTITY_HOMOGRAPHY,
  mapQuad,
  moveFrame,
  quadFromSize,
  shrinkPlanes,
  succeed,
  type CaptureOrigin,
  type CaptureSettings,
  type Detection,
  type EnhancementStep,
  type ErrorCode,
  type Frame,
  type FrameScore,
  type PageProportions,
  type Quad,
  type Result,
  type StageContext,
  type Stages,
} from '@stillscan/core';
import { refineQuad } from '@stillscan/detection/worker';
import {
  breathe,
  createAlignStage,
  createCollector,
  createFuseStage,
  createHalfPictures,
  createScoreStage,
  type Collector,
} from '@stillscan/fusion';
import { createGraphicsProvider } from '@stillscan/graphics';
import {
  createEnhanceStage,
  createExporter,
  createRectifyStage,
  DEFAULT_MAX_PIXELS,
  type WriteOptions,
} from '@stillscan/imaging';
import { connect, type WorkerClient } from '@stillscan/runtime';
import type { CaptureStep, PageBrightness, PictureTimings } from '../options';
import type { PageOperations } from '../page-operations';
import {
  createRemoteStages,
  type RemoteStages,
  type StageName,
} from './remote-stages';
import { chooseCorners } from './corners';
import { SPARING_NOISY_LIMIT } from '../phone-pace';
import { clock, setClock } from './clock';
import { createFinder, scaleQuad } from './finder';
import {
  brightnessOf,
  describeBrightness,
  isLostPicture,
  isPlausible,
} from './plausible';
import {
  measureBrightness,
  shrinkFrame,
  smallSize,
  toFrame,
  type SmallPicture,
} from './small-picture';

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
  readonly brightness: PageBrightness;
}

/** A finished page with all its pictures, which belong to the receiver. */
export interface FinishedPicture extends PageImages {
  readonly source: Frame;
  /** In the source's pixels. */
  readonly quad: Quad;
  readonly isDetected: boolean;
}

/** Small copies that are kept, at 1.2 MB each. The picture is hardly ever older. */
const MAX_SMALL_COPIES = 8;

/** Steps that are remembered. A page that stays in view for minutes must not fill the memory. */
const MAX_TIMELINE = 500;

type Answer<T> = Promise<Result<T, ErrorCode>>;

/** Paper with a few dark lines, in the size that the light of a real page is measured at. */
const madeUpPage = (): Frame => {
  const [width, height] = [362, 512];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const isLine = Math.floor(i / width) % 12 < 3 && i % width > 40;
    data.fill(isLine && i % 7 < 4 ? 60 : 220, i * 4, i * 4 + 3);
    data[i * 4 + 3] = 255;
  }
  return createFrame({
    type: 'pixels',
    pixels: { format: 'rgba8', width, height, data },
  });
};

const timed = async <T>(
  work: () => Promise<T>,
): Promise<readonly [value: T, milliseconds: number]> => {
  const start = performance.now();
  const value = await work();
  return [value, performance.now() - start];
};

/**
 * Waits before each new attempt after the GPU was taken away, in milliseconds.
 * An iPhone 11 showed nothing for 1.4 s, and a context that is made before the
 * browser is back is lost at once.
 */
const NEW_ATTEMPTS = [0, 300, 1500] as const;

/**
 * Pixels of a page after a context was lost, about 290 dpi on A4 and half of
 * the usual limit. Straightening and enhancing take several pictures of this
 * size.
 */
const FRUGAL_PIXELS = 8_000_000;

/**
 * Merging on a phone that takes a second for each frame. On simulated pages
 * three or four frames changed the words that could be read from 58 to 89 % at
 * a noise of 0.073, and by less than a point at 0.027 and 0.043.
 */
const SPARING_MERGE = { mergeFrom: 0.055, enoughFrames: 4 } as const;

/** So many impossible frames in a row are no accident. */
const MAX_IMPLAUSIBLE = 3;

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Everything the scanner's worker can do. The page starts the same file twice:
 * the finder only gets `load`, `detect` and `find`, the maker all the rest. So
 * the model never waits for a merge, nor a merge for the model.
 */
// The handlers' types are what the page's side is typed with.
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export const createOperations = () => {
  const graphics = createGraphicsProvider();
  /** The page asks for it, or has seen a loss before, perhaps in another scanner. */
  let wasLowBefore = false;
  /** Whether the page found the phone to be slow, so that it holds fewer pictures. */
  let isSlow = false;
  /** Whether merging takes long here, so that it has to change a lot. */
  let isSparing = false;
  /** Whether the built-in stage may merge frames in this browser. */
  let mayMerge = true;
  let toldLosses = 0;
  let implausibleCount = 0;

  /**
   * Whether to get by with less memory, for as long as the page lives: a phone
   * that took the GPU away once does it again for the same amount.
   */
  const isFrugal = (): boolean => {
    const losses = graphics.losses();
    if (losses > toldLosses) {
      toldLosses = losses;
      void page?.call('trouble', { type: 'graphics-lost' });
    }
    return wasLowBefore || losses > 0;
  };

  /** A phone may take the GPU away at any time. The next attempt gets a new context. */
  const withSecondChance = async <T>(
    work: () => Answer<T>,
    { signal }: StageContext,
  ): Answer<T> => {
    let result = await work();
    for (const pause of NEW_ATTEMPTS) {
      if (result.success || signal.aborted) {
        break;
      }
      const { code } = result.error;
      const hasLost = isFrugal();
      if (
        code !== 'graphics-lost' &&
        !(code === 'graphics-unavailable' && hasLost)
      ) {
        break;
      }
      await wait(pause);
      result = await work();
    }
    return result;
  };
  const exportPicture = createExporter(graphics);
  let page: WorkerClient<PageOperations> | undefined;
  let remote: RemoteStages | undefined;
  const halves = createHalfPictures();
  const builtIn: Omit<Stages, 'detect'> = {
    score: createScoreStage({
      // While the camera's picture is in memory anyway, a small copy costs next to nothing.
      onPlanes: (frame, planes, { noise = Infinity }) => {
        const { timestamp } = frame;
        const { strategy, noiseTarget } = {
          ...DEFAULT_CAPTURE_SETTINGS,
          ...currentSettings(),
        };
        // Only a noisy frame is going to be aligned.
        const mergeFrom = isSparing ? SPARING_MERGE.mergeFrom : 0;
        if (
          strategy === 'stacked' &&
          noise > Math.max(noiseTarget, mergeFrom)
        ) {
          halves.keep(frame, planes);
        }
        smallCopies = [
          ...smallCopies.slice(1 - MAX_SMALL_COPIES),
          { timestamp, picture: shrinkPlanes(planes, smallSize(planes)) },
        ];
      },
    }),
    align: createAlignStage({ halves }),
    fuse: createFuseStage(graphics),
    rectify: createRectifyStage(graphics, {
      maxPixels: () =>
        isFrugal() || isSlow ? FRUGAL_PIXELS : DEFAULT_MAX_PIXELS,
    }),
    enhance: createEnhanceStage(graphics),
  };
  let stages: typeof builtIn & Partial<Pick<Stages, 'detect'>> = builtIn;
  let captureSettings: Partial<CaptureSettings> = {};
  /** Of the page's part of the latest frames, for finding the corners in the finished picture. */
  let smallCopies: readonly {
    readonly timestamp: number;
    readonly picture: SmallPicture;
  }[] = [];

  /** Frames of the page in view. After it was finished it stays here, so that late frames are dropped. */
  let collection:
    | { readonly id: number; readonly collector: Collector; framesSeen: number }
    | undefined;

  /** What was done since the collection began, by `clock`. */
  let timeline: readonly CaptureStep[] = [];

  /** Does a step and remembers how long it took. */
  const note = async <T>(
    step: CaptureStep['step'],
    work: () => Promise<T>,
    describe?: (
      value: T,
    ) => Partial<
      Pick<CaptureStep, keyof FrameScore | 'misalignment' | 'parts'>
    >,
  ): Promise<T> => {
    const start = clock();
    const value = await work();
    timeline = [
      ...timeline.slice(1 - MAX_TIMELINE),
      {
        step,
        worker: 'maker',
        start,
        duration: clock() - start,
        ...describe?.(value),
      },
    ];
    return value;
  };

  /** What the app asked for, without merging where that is not safe. */
  const currentSettings = (): Partial<CaptureSettings> =>
    stages.fuse === builtIn.fuse && (!mayMerge || isFrugal())
      ? {
          ...captureSettings,
          strategy: 'sharpest',
          // The least there is: two frames at hand.
          ...(isFrugal() && { memoryLimit: 0 }),
        }
      : {
          ...captureSettings,
          ...(isSlow && { memoryLimit: 0 }),
          ...(isSparing && {
            noisyTimeLimit:
              captureSettings.noisyTimeLimit ?? SPARING_NOISY_LIMIT,
          }),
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
        (scored) => (scored.success ? scored.value : {}),
      ),
    align: (input, context) =>
      note(
        'align',
        () => align(input, context),
        (done) => {
          const why = done.success
            ? done.value.flatMap((alignment) =>
                alignment.aligned ? [] : (alignment.why ?? []),
              )
            : [];
          return {
            parts: [frameArea(input.reference), frameArea(input.frames[0])],
            ...(why.length > 0 && { misalignment: why[0] }),
          };
        },
      ),
    fuse: async (input, context) => {
      // Lost while these frames were collected. One good one has to do.
      if (fuse === builtIn.fuse && isFrugal()) {
        return fail('graphics-lost', 'no more merging after a loss');
      }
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

  /** Turns black frames away, and asks for another camera when nothing else comes. */
  const checkFrame = (score: FrameScore): boolean => {
    if (stages.score !== builtIn.score || isPlausible(score)) {
      implausibleCount = 0;
      return true;
    }
    implausibleCount++;
    if (implausibleCount % MAX_IMPLAUSIBLE === 0) {
      void page?.call('trouble', { type: 'black-pictures' });
    }
    return false;
  };

  /** Tells why there is no stack when that was decided here and not by the app or the light. */
  const explain = (origin: CaptureOrigin): CaptureOrigin => {
    if (origin.strategy === 'stacked') {
      return origin;
    }
    const { strategy, noiseTarget } = {
      ...DEFAULT_CAPTURE_SETTINGS,
      ...captureSettings,
    };
    const { reason, noise = 0 } = origin;
    if (reason === 'requested' && strategy !== 'sharpest') {
      return { ...origin, reason: 'unsafe-to-merge' };
    }
    return reason === 'low-noise' && isSparing && noise > noiseTarget
      ? { ...origin, reason: 'not-worth-it' }
      : origin;
  };

  const endCollection = (): void => {
    collection?.collector.discard();
    remote?.release();
  };

  const collectorFor = (id: number): NonNullable<typeof collection> => {
    if (collection?.id !== id) {
      endCollection();
      timeline = [];
      smallCopies = [];
      halves.clear();
      const created = {
        id,
        framesSeen: 0,
        collector: createCollector({
          stages: notedStages(stages),
          settings: currentSettings(),
          ...(isSparing && { sparing: SPARING_MERGE }),
          onState: ({ progress, isReady, isNoisy, isMoving, singleNoise }) =>
            void page?.call('progress', {
              collectionId: id,
              progress,
              isReady,
              isNoisy,
              isMoving,
              ...(singleNoise !== undefined && { singleNoise }),
            }),
          onProblem: (problem) => void page?.call('problem', problem),
          isPlausible: checkFrame,
        }),
      };
      collection = created;
      return created;
    }
    return collection;
  };

  /** Asks the app's own stage, which gets the picture itself, or the finder, which gets the small copy. */
  const search = async (
    source: Frame,
    small: SmallPicture,
    context: StageContext,
  ): Answer<Detection> => {
    if (stages.detect) {
      return stages.detect({ frame: source }, context);
    }
    const found = await page?.call(
      'findPage',
      { frame: toFrame(small) },
      {
        ...context,
        // The edges are looked for in it afterwards.
        keepFrames: true,
      },
    );
    if (!found) {
      return fail('detection-failed', 'not connected');
    }
    return found.success && found.value.found
      ? succeed({
          ...found.value,
          quad: scaleQuad(found.value.quad, small, source),
        })
      : found;
  };

  /** Where the page is in a picture that is to become a page. Nothing when there is none. */
  const findCorners = async (
    source: Frame,
    expected: Quad | undefined,
    small: SmallPicture | undefined,
    context: StageContext,
  ): Promise<Quad | undefined> => {
    if (!small) {
      return expected;
    }
    const seen = await search(source, small, context);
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
    withSecondChance(
      () => stages.enhance({ frame, steps, frameCount }, context),
      context,
    );

  /** Straightens and enhances a borrowed source, whatever comes out. */
  const tryPage = async (
    source: Frame,
    quad: Quad,
    proportions: PageProportions | undefined,
    { steps, focalLength }: PageRecipe,
    frameCount: number,
    context: StageContext,
  ): Answer<Omit<PageImages, 'brightness'>> => {
    const [rectified, rectifyTime] = await timed(() =>
      withSecondChance(
        () =>
          stages.rectify(
            {
              frame: source,
              quad,
              ...(proportions && { proportions }),
              ...(focalLength !== undefined && { focalLength }),
            },
            context,
          ),
        context,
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
   * Straightens and enhances a borrowed source. A page that comes out black is
   * made again once, and then it is an error. On an iPhone 13 a frame that had
   * been measured bright was empty after the context was lost.
   *
   * @param expected - How bright the page was in the source, if anybody knows.
   */
  const makePage = async (
    expected: number | undefined,
    ...input: Parameters<typeof tryPage>
  ): Answer<PageImages> => {
    let brightness: PageBrightness = {};
    for (const pause of [NEW_ATTEMPTS[1], undefined]) {
      const made = await tryPage(...input);
      if (!made.success) {
        return made;
      }
      const { straightened, image } = made.value;
      const [before, after] = [brightnessOf(straightened), brightnessOf(image)];
      brightness = {
        ...(expected !== undefined && { source: expected }),
        ...(before !== undefined && { straightened: before }),
        ...(after !== undefined && { finished: after }),
      };
      if (
        !isLostPicture(straightened, expected) &&
        !isLostPicture(image, expected)
      ) {
        return succeed({ ...made.value, brightness });
      }
      straightened.close();
      image.close();
      if (pause !== undefined) {
        await wait(pause);
      }
    }
    return fail(
      'graphics-lost',
      `the page came out black: ${describeBrightness(brightness)}`,
    );
  };

  /**
   * Turns a picture into a page. The page is looked for in this very picture,
   * because the hand moved since the last look at the live one, and then the
   * corners move onto the paper's edges. Without `expected` nothing tells a
   * wrong corner from a right one: the first detection counts.
   *
   * @param source - Taken over: it is in the result, or closed.
   * @param expected - Where the page was last seen, in the source's pixels.
   * @param known - A small copy of exactly this source, if there is one. It
   *   also tells how bright the page has to be.
   */
  const finishPicture = async (
    source: Frame,
    expected: Quad | undefined,
    recipe: PageRecipe,
    frameCount: number,
    context: StageContext,
    known?: SmallPicture,
  ): Answer<FinishedPicture> => {
    try {
      const small = known ?? shrinkFrame(source);
      const [quad, detect] = await timed(() =>
        findCorners(source, expected, small, context),
      );
      await breathe();
      const made = await makePage(
        small &&
          measureBrightness(
            small,
            quad ? scaleQuad(quad, source, small) : quadFromSize(small),
          ),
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
        timings: { detect, ...made.value.timings },
      });
    } catch (error) {
      source.close();
      throw error;
    }
  };

  return {
    ...createFinder(
      () => stages.detect,
      (share) =>
        void page?.call('loading', {
          ...(share !== undefined && { progress: share }),
        }),
    ),

    /** Has to be the first call. */
    connect: async ({
      port,
      replaced,
      capture,
      now,
      isMemoryLow,
      isSlowPhone,
      mergesSparingly,
      mayMergeFrames,
    }: {
      readonly port: MessagePort;
      readonly replaced: readonly StageName[];
      readonly capture: Partial<CaptureSettings>;
      /** The page's time, by `clock`. */
      readonly now: number;
      /** A worker of this page has lost its GPU before. */
      readonly isMemoryLow: boolean;
      readonly isSlowPhone: boolean;
      /** Merging takes long on this phone. */
      readonly mergesSparingly: boolean;
      /** Whether merging is safe in this browser. */
      readonly mayMergeFrames: boolean;
    }): Answer<undefined> => {
      setClock(now);
      const { client } = connect<PageOperations>(port, () => port.close());
      port.start();
      page = client;
      remote = createRemoteStages(client, replaced);
      stages = { ...stages, ...remote.stages };
      captureSettings = capture;
      wasLowBefore = isMemoryLow;
      isSlow = isSlowPhone;
      isSparing = mergesSparingly;
      mayMerge = mayMergeFrames;
      return succeed(undefined);
    },

    /** From the next collection on: the phone, or merging on it, turned out to be slow. */
    relax: async ({
      isSlowPhone,
    }: {
      readonly isSlowPhone: boolean;
    }): Answer<undefined> => {
      isSlow = isSlowPhone;
      isSparing = true;
      return succeed(undefined);
    },

    /**
     * Compiles the shaders and runs the code once, on a small made-up page.
     * On the first phone that took 0.3 to 0.8 s of the first page. It is
     * called while the model loads, when there is nothing else to do.
     */
    prepare: async (
      { steps }: { readonly steps: readonly EnhancementStep[] },
      context: StageContext,
    ): Answer<undefined> => {
      const page = madeUpPage();
      const quad = quadFromSize(page);
      try {
        if (stages.rectify === builtIn.rectify) {
          const made = await stages.rectify({ frame: page, quad }, context);
          if (made.success) {
            made.value.frame.close();
          }
          await breathe();
        }
        if (stages.enhance === builtIn.enhance) {
          const made = await stages.enhance(
            { frame: page, steps, frameCount: 1 },
            context,
          );
          if (made.success) {
            made.value.close();
          }
          await breathe();
        }
        if (
          stages.align === builtIn.align &&
          currentSettings().strategy !== 'sharpest'
        ) {
          await stages.align(
            { reference: page, frames: [page], quad },
            context,
          );
          await breathe();
        }
        if (
          stages.fuse === builtIn.fuse &&
          currentSettings().strategy !== 'sharpest'
        ) {
          const opened = await stages.fuse({ reference: page, quad }, context);
          if (opened.success) {
            await opened.value.add(
              {
                frame: page,
                referenceToFrame: IDENTITY_HOMOGRAPHY,
                earlier: [],
              },
              context,
            );
            const read = await opened.value.read(context);
            if (read.success) {
              read.value.close();
            }
            opened.value.close();
          }
        }
        return succeed(undefined);
      } finally {
        page.close();
      }
    },

    /** Gives a live frame to a collection, which starts with its first frame. Answers when the frame was looked at. */
    collect: async ({
      collectionId,
      frame,
      quad,
      exposureTime,
    }: {
      readonly collectionId: number;
      readonly frame: Frame;
      readonly quad?: Quad;
      /** In milliseconds, when the scanner has set it. */
      readonly exposureTime?: number;
    }): Answer<undefined> => {
      const target = collectorFor(collectionId);
      target.framesSeen++;
      await note('look', () =>
        target.collector.offer(moveFrame(frame), quad, exposureTime),
      );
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
        /** When the shutter was, by `clock`. This thread may have been busy since. */
        readonly shutter: number;
        /** The page has decided already that no more frames come. */
        readonly isTaken: boolean;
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
      const [captured, collectTime] = await timed(() =>
        target.collector.finish(context, {
          ...(input.isTaken
            ? { timeLimit: 0 }
            : { waited: Math.max(clock() - input.shutter, 0) }),
          // From here on the phone may move, and live frames would only take time from the page.
          onTaken: () =>
            void page?.call('taken', { collectionId: input.collectionId }),
        }),
      );
      remote?.release();
      const steps = timeline;
      if (!captured.success) {
        return captured;
      }
      const { frame, quad } = captured.value;
      const origin = explain(captured.value.origin);
      const { x: left, y: top } = frameArea(frame);
      // A stack lies on the grid of its reference and has its time.
      const small = smallCopies.find(
        ({ timestamp }) => timestamp === frame.timestamp,
      )?.picture;
      smallCopies = [];
      halves.clear();
      const finished = await finishPicture(
        frame,
        // What came with the frame itself fits better than what was seen last.
        quad ??
          (input.quad &&
            mapQuad(input.quad, ({ x, y }) => ({ x: x - left, y: y - top }))),
        input,
        origin.frameCount,
        context,
        small,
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
      makePage(undefined, frame, quad, undefined, recipe, frameCount, context),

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
      if (!image.success) {
        return image;
      }
      if (isLostPicture(image.value)) {
        image.value.close();
        return fail('graphics-lost', 'the page came out black');
      }
      return succeed({ image: image.value, milliseconds });
    },

    /** Writes a picture to a file. A page's rotation only happens here: its pictures are kept as they are. */
    write: (
      {
        frame,
        options,
      }: { readonly frame: Frame; readonly options: WriteOptions },
      context: StageContext,
    ): Answer<Blob> =>
      withSecondChance(() => exportPicture(frame, options, context), context),
  };
};

export type ScannerOperations = ReturnType<typeof createOperations>;
