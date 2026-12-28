import {
  DEFAULT_CAPTURE_SETTINGS,
  fail,
  IDENTITY_HOMOGRAPHY,
  quadFromSize,
  succeed,
  type AlignedFrame,
  type CaptureOrigin,
  type CaptureResult,
  type CaptureSettings,
  type FallbackReason,
  type Frame,
  type FrameScore,
  type FrameStack,
  type Homography,
  type Quad,
  type Rect,
  type Result,
  type StackReading,
  type StageContext,
  type Stages,
  type StopReason,
} from '@stillscan/core';
import { breathe } from './breathe';
import { cropFrame, pageArea, quadInArea } from './crop';
import { createLumaReader } from './luma';
import { measureEdgeSharpness } from './sharpness';
import { STACK_FRAMES } from './stack';

/** Frames less sharp than this share of the best one would only blur the stack. */
const MIN_RELATIVE_SHARPNESS = 0.85;

/** The least edge sharpness of a stack, as a share of the best frame's. Below it the blur costs more than the noise. */
const MIN_STACK_SHARPNESS = 0.85;

/**
 * The same for noisy frames, where a stack has much more to win. In dim light
 * stacks came out at 0.8 to 0.9, and all of 12 simulated pages were easier to
 * read than the sharpest frame (`docs/benchmark.md`). With a very shaky hand on
 * top, one at 0.61 still was and one at 0.40 was not.
 */
const MIN_NOISY_STACK_SHARPNESS = 0.55;

/** From this noise of a single frame on, as in `noiseTarget`, it counts as noisy. In good light it is about 0.006. */
const NOISY_FRAME = 0.01;

/** From this sharpness on, relative to the reference, a frame is worth starting again from it. */
const NEW_REFERENCE_SHARPNESS = 1.1;

/** Each new reference throws work away. A hand that slowly comes to rest must not go on like that forever. */
const MAX_RESTARTS = 3;

/**
 * Frames in a row that do not fit a reference with next to nothing on it. Two
 * against one: then the reference is the odd one, most likely from before the
 * hand came to rest. A third try took a phone another 0.3 s.
 */
const MAX_STRAYS = 2;

/**
 * From this number on, one more frame removes less than 2 % of the noise.
 * Doubling the time would not be worth a third less noise either.
 */
const ENOUGH_FRAMES = 25;

/**
 * Frames to look at before a picture is good enough. In good light the noise
 * target is reached after three or four, before a sharper one had a chance. On
 * 21 simulated hand-held bursts a minimum of 8 lowered the mean error against
 * the clean page from 1.04 to 0.94 % with little tremor and from 2.63 to
 * 2.46 % with a lot; the worst picture went from 4.2 to 3.0 %. A minimum of 5
 * changed nothing, 10 hardly more. Frames count from before the shutter, so
 * this rarely costs time.
 */
const FRAMES_TO_PICK_FROM = 8;

/**
 * The same once the person was asked to hold still: with the one that is
 * looked at just then. The others only had a small gain, and people feel every
 * tenth of a second.
 */
const FRAMES_AFTER_SHUTTER = 2;

/**
 * Milliseconds in which frames that were taken already may still be merged
 * after the picture is taken. Nobody has to hold still for that, but the page
 * comes later by as much.
 */
const MERGE_AFTER = 1500;

/**
 * Milliseconds a capture waits for its very first frame, whatever the limits
 * say. Without one there is no picture, and right after the start a slow phone
 * is busy with the model.
 */
const FIRST_FRAME_LIMIT = 5000;

/** Latest readings of noise and time that count. The light and the load change. */
const REMEMBERED = 5;

/** Most frames at hand that are in the stack already. More would only cost memory. */
const MAX_RESERVE = 4;
/** Most frames in memory next to the running picture. */
const MAX_FRAMES = 9;

/** Something that went wrong without spoiling the capture. For a developer's log. */
export interface CaptureProblem {
  readonly step: 'crop' | 'score' | 'align' | 'fuse' | 'compare';
  readonly detail: string;
}

/** How far the picture is. */
export interface CollectorState extends StackReading {
  /**
   * 0 to 1 towards the picture asked for. At 1, more frames only help when
   * they are much sharper. It never falls while frames are only added, but may
   * when a much sharper frame makes the stack start again.
   */
  readonly progress: number;
  /** Whether `finish` needs no more frames. True long before the progress is at its end. */
  readonly isReady: boolean;
  /** Whether single frames have more noise than asked for, so that several are needed. */
  readonly isNoisy: boolean;
}

export interface FinishOptions {
  /** Replaces both limits of the settings. With 0 it takes what is there. */
  readonly timeLimit?: number;
  /** Milliseconds that were waited already, which count against the limit. */
  readonly waited?: number;
  /**
   * No more frames are needed: the person may move. What follows only works
   * on frames at hand. Not called when the capture fails before that.
   */
  readonly onTaken?: () => void;
}

export interface CollectorOptions {
  readonly stages: Pick<Stages, 'score' | 'align' | 'fuse'>;
  readonly settings?: Partial<CaptureSettings>;
  /** Called after each step that changed something. */
  readonly onState?: (state: CollectorState) => void;
  readonly onProblem?: (problem: CaptureProblem) => void;
  /**
   * Whether a frame with this score can be a picture at all. One that cannot,
   * such as a black one, is dropped as if it had never come.
   */
  readonly isPlausible?: (score: FrameScore) => boolean;
}

/** Collects frames of one page and turns them into one picture. For the next page, make a new one. */
export interface Collector {
  /**
   * Offers a frame and hands it over: it is closed when it is not needed.
   * While an earlier frame is still being looked at, the new one is dropped,
   * so offer whatever the camera delivers. The promise settles when this frame
   * was looked at or dropped; it never rejects because of the frame.
   *
   * @param quad - The page in the frame's pixels. Without it the whole
   *   picture is used.
   */
  readonly offer: (frame: Frame, quad?: Quad) => Promise<void>;
  /**
   * Asks for the picture. Resolves at once when it is good enough already;
   * otherwise keep offering frames until it does. Call it once; it ends the
   * collector.
   *
   * It fails with `capture-failed` only when there was no usable frame, and
   * with `aborted` after `discard` or when the signal says so.
   *
   */
  readonly finish: (
    context: StageContext,
    options?: FinishOptions,
  ) => Promise<Result<CaptureResult, 'capture-failed' | 'aborted'>>;
  /** Throws everything away, for example because the page left. */
  readonly discard: () => void;
}

interface Entry {
  readonly frame: Frame;
  /** The page in the frame's pixels. */
  readonly quad?: Quad;
  /** 0 when scoring failed. */
  readonly sharpness: number;
  /** A reference that this frame does not fit to. Trying the two again would only take time. */
  readonly misfitOf?: Frame;
}

/** An entry that is part of the stack. */
interface StackedEntry extends Entry, AlignedFrame {}

const EMPTY_READING: StackReading = {
  frameCount: 0,
  noise: 1,
  sharpness: 1,
  isSettled: false,
};

/** The middle of a few numbers. */
const medianOf = (values: readonly number[]): number | undefined =>
  [...values].sort((a, b) => a - b)[values.length >> 1];

const sharpestOf = <T extends Entry>(entries: readonly T[]): T | undefined =>
  entries.reduce<T | undefined>(
    (best, entry) => (!best || entry.sharpness > best.sharpness ? entry : best),
    undefined,
  );

const leastSharpOf = <T extends Entry>(entries: readonly T[]): T | undefined =>
  entries.reduce<T | undefined>(
    (worst, entry) =>
      !worst || entry.sharpness < worst.sharpness ? entry : worst,
    undefined,
  );

/** How many frames fit next to the running picture, counting the one that is being looked at. */
const framesThatFit = (memoryLimit: number, area: Rect): number =>
  Math.min(
    Math.max(
      Math.floor(memoryLimit / (area.width * area.height * 4) - STACK_FRAMES),
      2,
    ),
    MAX_FRAMES,
  );

/** Makes a collector. The stages can be shared by all collectors of an app. */
export const createCollector = ({
  stages,
  settings: overrides,
  onState,
  onProblem,
  isPlausible = () => true,
}: CollectorOptions): Collector => {
  const settings = { ...DEFAULT_CAPTURE_SETTINGS, ...overrides };
  const isStacking = settings.strategy === 'stacked';
  // A stack of one is no stack, whatever the settings say.
  const minStacked = Math.max(settings.minStacked, 2);
  const controller = new AbortController();
  const { signal } = controller;
  const context: StageContext = { signal };

  /** Good frames that are not in the stack yet. */
  let waiting: readonly Entry[] = [];
  /** Frames in the stack that are still at hand. The first one is the reference. */
  let reserve: readonly StackedEntry[] = [];
  let stack: FrameStack | undefined;
  let reading = EMPTY_READING;
  let maxFrames = MAX_FRAMES;
  /** Whether a frame is on its way from the queue into the stack. */
  let isAdding = false;
  let bestSharpness = 0;
  let seenCount = 0;
  let strays = 0;
  let hasStrays = false;
  let restarts = 0;
  let isBroken = false;
  let progress = 0;
  /** Noise of the latest single frames, and how long looking at one and adding one took. */
  let noises: readonly number[] = [];
  let lookTimes: readonly number[] = [];
  let mergeTimes: readonly number[] = [];
  /** By `performance.now()`. From then on no merge starts that is not over by then. */
  let mergeUntil = Infinity;
  /** `finish` has all the frames it needs. */
  let isTaken = false;
  let phase: 'collecting' | 'finishing' | 'over' = 'collecting';
  let intake: Promise<void> | undefined;
  let work: Promise<void> | undefined;
  let wake: (() => void) | undefined;

  const report = (step: CaptureProblem['step'], error: unknown): void => {
    // An abort makes everything fail. That is not a problem worth logging.
    if (!signal.aborted) {
      onProblem?.({ step, detail: String(error) });
    }
  };

  /**
   * Runs a stage. A replaced stage may break its contract and throw; that must
   * not cost the picture, so it becomes a reported problem like any failure.
   */
  const attempt = async <T>(
    step: CaptureProblem['step'],
    run: () => Promise<Result<T>>,
  ): Promise<T | undefined> => {
    try {
      const result = await run();
      if (result.success) {
        return result.value;
      }
      const { code, detail } = result.error;
      report(step, detail ? `${code}: ${detail}` : code);
    } catch (error) {
      report(step, error);
    }
    return undefined;
  };

  const reference = (): StackedEntry | undefined => reserve[0];

  /** Noise of one frame, as the score stage measured it, or as the stack tells afterwards. */
  const singleNoise = (): number | undefined =>
    medianOf(noises) ??
    (reading.frameCount > 1
      ? reading.noise * Math.sqrt(reading.frameCount)
      : undefined);

  /** One frame is good enough. Unknown when nobody measured it: then frames are merged. */
  const isClean = (): boolean => {
    const noise = medianOf(noises);
    return noise !== undefined && noise <= settings.noiseTarget;
  };

  const isMerging = (): boolean => isStacking && !isClean();

  /** Several frames are surely needed, which is worth a longer hold. */
  const isNoisy = (): boolean =>
    isMerging() && (singleNoise() ?? 0) > settings.noiseTarget;

  /** Frames the picture needs. Noise falls with the square root of their number. */
  const wantedFrames = (): number | undefined => {
    const noise = singleNoise();
    return (
      noise &&
      Math.min(
        Math.max(
          Math.ceil((noise / Math.max(settings.noiseTarget, 1e-6)) ** 2),
          minStacked,
        ),
        ENOUGH_FRAMES,
      )
    );
  };

  /** Why nothing more is needed, if so. */
  const doneBecause = (): StopReason | undefined => {
    if (!isMerging()) {
      return (seenCount >= FRAMES_TO_PICK_FROM && waiting.length > 0) ||
        (isClean() && reserve.length > 0 && seenCount >= FRAMES_TO_PICK_FROM)
        ? 'target-reached'
        : undefined;
    }
    if (isBroken) {
      return waiting.length + reserve.length > 0
        ? 'stacking-failed'
        : undefined;
    }
    if (reading.frameCount < minStacked || seenCount < FRAMES_TO_PICK_FROM) {
      return undefined;
    }
    if (reading.isSettled && reading.noise <= settings.noiseTarget) {
      return 'target-reached';
    }
    return reading.frameCount >= ENOUGH_FRAMES ? 'no-gain' : undefined;
  };

  const isMisfit = ({ misfitOf }: Entry): boolean =>
    misfitOf !== undefined && misfitOf === reference()?.frame;

  /** Frames that a merge can still use: those that wait, and the one on its way. */
  const countWaiting = (): number =>
    waiting.filter((entry) => !isMisfit(entry)).length + (isAdding ? 1 : 0);

  /** How many merges fit into a time. All of them as long as nobody knows how long one takes. */
  const mergesWithin = (milliseconds: number): number =>
    Math.floor(Math.max(milliseconds, 0) / (medianOf(mergeTimes) ?? 1));

  /**
   * Why a capture needs no more frames, if so. Frames at hand count, because
   * they can be merged when nobody holds still any more.
   */
  const enoughBecause = (): StopReason | undefined => {
    const done = doneBecause();
    if (done) {
      return done;
    }
    const looked = seenCount + (intake ? 1 : 0);
    if (!isMerging()) {
      return waiting.length + reserve.length > 0 &&
        looked >= FRAMES_AFTER_SHUTTER
        ? 'target-reached'
        : undefined;
    }
    const { frameCount, isSettled, noise } = reading;
    if (frameCount >= minStacked) {
      if (!isSettled) {
        return undefined;
      }
      if (noise <= settings.noiseTarget) {
        return 'target-reached';
      }
    }
    const wanted = wantedFrames();
    // After a frame that did not fit, the next has to show that others do.
    const isProven = !hasStrays || frameCount > 1;
    const reachable =
      frameCount +
      (isProven ? Math.min(countWaiting(), mergesWithin(MERGE_AFTER)) : 0);
    return wanted !== undefined && reachable >= wanted
      ? wanted < ENOUGH_FRAMES
        ? 'target-reached'
        : 'no-gain'
      : undefined;
  };

  /** Whether not even the smallest stack can be made of what comes in this time. */
  const isOutOfReach = (milliseconds: number): boolean => {
    const { frameCount } = reading;
    const lookTime = medianOf(lookTimes);
    if (!isMerging() || frameCount >= minStacked || lookTime === undefined) {
      return false;
    }
    const frames = countWaiting() + Math.floor(milliseconds / lookTime);
    return (
      frameCount + Math.min(frames, mergesWithin(milliseconds + MERGE_AFTER)) <
      minStacked
    );
  };

  const publish = (): void => {
    if (phase === 'over') {
      return;
    }
    const { frameCount, noise } = reading;
    const reached = isMerging()
      ? Math.min(
          frameCount / minStacked,
          seenCount / FRAMES_TO_PICK_FROM,
          Math.max(
            // Noise falls with the square root of the number of frames.
            (settings.noiseTarget / Math.max(noise, 1e-6)) ** 2,
            frameCount / ENOUGH_FRAMES,
          ),
        )
      : seenCount / FRAMES_TO_PICK_FROM;
    progress = doneBecause()
      ? 1
      : Math.min(Math.max(reached, progress < 1 ? progress : 0), 0.99);
    onState?.({
      ...reading,
      progress,
      isReady: enoughBecause() !== undefined,
      isNoisy: isNoisy(),
    });
    wake?.();
  };

  const isWorthRestarting = ({ sharpness }: Entry): boolean =>
    restarts < MAX_RESTARTS &&
    sharpness > (reference()?.sharpness ?? Infinity) * NEW_REFERENCE_SHARPNESS;

  /** Frames in memory, without the one that is being looked at. */
  const countAtHand = (): number =>
    waiting.length + reserve.length + (isAdding ? 1 : 0);

  /** The reference and one more always have a place. Then one is left for looking at the next. */
  const maxAtHand = (): number => (isStacking ? Math.max(maxFrames - 1, 2) : 1);

  const dropFromWaiting = (entry: Entry): void => {
    waiting = waiting.filter((other) => other !== entry);
    entry.frame.close();
  };

  /** Closes what is not worth its memory. */
  const tidy = (): void => {
    waiting
      .filter(
        ({ sharpness }) => sharpness < bestSharpness * MIN_RELATIVE_SHARPNESS,
      )
      .forEach(dropFromWaiting);
    while (waiting.length > 0 && countAtHand() > maxAtHand()) {
      const worst =
        leastSharpOf(waiting.filter(isMisfit)) ?? leastSharpOf(waiting);
      if (!worst) {
        return;
      }
      dropFromWaiting(worst);
    }
  };

  const enqueue = (entry: Entry): void => {
    // A finished picture can only be improved by a much sharper frame.
    if (doneBecause() && isMerging() && !isWorthRestarting(entry)) {
      entry.frame.close();
      return;
    }
    bestSharpness = Math.max(bestSharpness, entry.sharpness);
    waiting = [...waiting, entry];
    tidy();
    startWork();
  };

  /** A function, because the phase may change during any `await`. */
  const isOver = (): boolean => phase === 'over';

  /** Tells before the frame is copied whether it would stay. */
  const isWorthKeeping = (sharpness: number): boolean => {
    const atHand = [...waiting, ...reserve];
    return (
      atHand.length === 0 ||
      (isMerging()
        ? sharpness >= bestSharpness * MIN_RELATIVE_SHARPNESS
        : // Only one of them becomes the picture.
          atHand.every((entry) => sharpness > entry.sharpness))
    );
  };

  const examine = async (frame: Frame, quad?: Quad): Promise<void> => {
    const start = performance.now();
    const area = quad
      ? pageArea(quad, frame)
      : { x: 0, y: 0, width: frame.width, height: frame.height };
    maxFrames = framesThatFit(settings.memoryLimit, area);
    // Judged where it is. Only a frame that is kept is worth a copy.
    const score = await attempt('score', () =>
      stages.score({ frame, ...(quad && { quad }) }, context),
    );
    if (isOver()) {
      frame.close();
      return;
    }
    if (score && !isPlausible(score)) {
      frame.close();
      report('score', `impossible picture: ${JSON.stringify(score)}`);
      return;
    }
    if (score?.noise !== undefined) {
      noises = [...noises, score.noise].slice(-REMEMBERED);
    }
    const sharpness = score?.sharpness ?? 0;
    let part: Frame | undefined;
    if (isWorthKeeping(sharpness)) {
      try {
        part = await cropFrame(frame, area);
      } catch (error) {
        report('crop', error);
      }
    } else {
      frame.close();
    }
    if (isOver()) {
      part?.close();
      return;
    }
    seenCount++;
    lookTimes = [...lookTimes, performance.now() - start].slice(-REMEMBERED);
    if (part) {
      enqueue({
        frame: part,
        ...(quad && { quad: quadInArea(quad, area) }),
        sharpness,
      });
    }
    // Also a frame that is dropped can be the last one to look at.
    publish();
  };

  /** Makes room in the reserve: the reference stays, then the sharpest. */
  const trimReserve = (): void => {
    const max = Math.min(
      Math.max(Math.floor(maxAtHand() * 0.6), 1),
      MAX_RESERVE,
    );
    while (reserve.length > max) {
      const worst = leastSharpOf(reserve.slice(1));
      reserve = reserve.filter((entry) => entry !== worst);
      worst?.frame.close();
    }
  };

  const openStack = async (first: Entry): Promise<void> => {
    stack?.close();
    // What was in the stack goes in again, on the grid of the new reference.
    waiting = [...waiting, ...reserve];
    reserve = [{ ...first, referenceToFrame: IDENTITY_HOMOGRAPHY }];
    strays = 0;
    reading = { ...EMPTY_READING, frameCount: 1 };
    const { frame, quad } = first;
    stack = await attempt('fuse', () =>
      stages.fuse({ reference: frame, ...(quad && { quad }) }, context),
    );
    if (!stack) {
      isBroken = true;
    }
    tidy();
  };

  const restartFrom = async (entry: Entry): Promise<void> => {
    restarts++;
    await openStack(entry);
  };

  const align = async (entry: Entry): Promise<Homography | undefined> => {
    const { frame, quad } = reserve[0];
    const alignments = await attempt('align', () =>
      stages.align(
        {
          reference: frame,
          frames: [entry.frame],
          quads: [entry.quad],
          ...(quad && { quad }),
        },
        context,
      ),
    );
    const alignment = alignments?.[0];
    return alignment?.aligned ? alignment.referenceToFrame : undefined;
  };

  const addToStack = async (entry: Entry): Promise<void> => {
    const referenceToFrame = await align(entry);
    if (signal.aborted) {
      entry.frame.close();
      return;
    }
    if (!referenceToFrame) {
      strays++;
      hasStrays = true;
      if (reading.frameCount >= minStacked || restarts >= MAX_RESTARTS) {
        entry.frame.close();
      } else if (strays >= MAX_STRAYS) {
        // What is in the stack does not fit to this one any better than the other way round.
        reserve = reserve.map((other) => ({ ...other, misfitOf: entry.frame }));
        await restartFrom(entry);
      } else {
        // It may well fit the next reference.
        waiting = [...waiting, { ...entry, misfitOf: reserve[0].frame }];
        tidy();
      }
      return;
    }
    strays = 0;
    const added: StackedEntry = { ...entry, referenceToFrame };
    const next = await attempt(
      'fuse',
      async () =>
        stack?.add(
          { frame: entry.frame, referenceToFrame, earlier: reserve },
          context,
        ) ?? fail('capture-failed', 'no stack'),
    );
    reserve = [...reserve, added];
    if (next) {
      reading = next;
      trimReserve();
    } else if (restarts < MAX_RESTARTS && !signal.aborted) {
      // Losing the GPU is normal on a phone. The frames are still there.
      const [first, ...others] = reserve;
      reserve = others;
      await restartFrom(first);
    } else {
      isBroken = true;
    }
  };

  /**
   * Takes the next frame out of the queue: the sharpest, because the best
   * references and the best frames come first. One that did not fit an earlier
   * reference has to wait for the others.
   */
  const takeNext = (): Entry | undefined => {
    const next =
      sharpestOf(waiting.filter(({ misfitOf }) => !misfitOf)) ??
      sharpestOf(waiting.filter((entry) => !isMisfit(entry)));
    if (!next || (doneBecause() && !isWorthRestarting(next))) {
      return undefined;
    }
    waiting = waiting.filter((entry) => entry !== next);
    return next;
  };

  const workThroughQueue = async (): Promise<void> => {
    for (;;) {
      // Page detection shares this thread. Let it, and new frames, go first.
      await breathe();
      const next =
        phase === 'over' || isBroken || !isMerging() || !hasTimeToMerge()
          ? undefined
          : takeNext();
      if (!next) {
        return;
      }
      if (!reference()) {
        await openStack(next);
      } else if (isWorthRestarting(next)) {
        await restartFrom(next);
      } else {
        isAdding = true;
        const start = performance.now();
        const before = restarts;
        await addToStack(next);
        // Starting again is not what the next merge will take.
        if (restarts === before) {
          mergeTimes = [...mergeTimes, performance.now() - start].slice(
            -REMEMBERED,
          );
        }
        isAdding = false;
      }
      publish();
    }
  };

  const hasTimeToMerge = (): boolean =>
    mergeUntil === Infinity || mergesWithin(mergeUntil - performance.now()) > 0;

  function startWork(): void {
    if (!work && isMerging()) {
      const run = async (): Promise<void> => {
        try {
          await workThroughQueue();
        } finally {
          work = undefined;
          wake?.();
        }
      };
      work = run();
    }
  }

  const closeAll = (except?: Frame): void => {
    phase = 'over';
    [...waiting, ...reserve].forEach(({ frame }) => {
      if (frame !== except) {
        frame.close();
      }
    });
    waiting = [];
    reserve = [];
    stack?.close();
    stack = undefined;
  };

  const discard = (): void => {
    if (phase === 'over') {
      return;
    }
    controller.abort();
    // A running step still uses its frames and the stack.
    if (!work) {
      closeAll();
    } else {
      phase = 'over';
      void work.finally(() => closeAll());
    }
    wake?.();
  };

  /** The stack's picture, or why it is not worth using. */
  const readStack = async (
    best: Entry,
  ): Promise<Frame | { readonly reason: FallbackReason }> => {
    if (!isMerging()) {
      return { reason: 'low-noise' };
    }
    if (isBroken || !stack) {
      return { reason: isBroken ? 'stacking-failed' : 'too-few-sharp' };
    }
    if (reading.frameCount < minStacked) {
      return { reason: hasStrays ? 'too-few-aligned' : 'too-few-sharp' };
    }
    const { read, close } = stack;
    const picture = await attempt('fuse', () => read(context));
    close();
    if (!picture) {
      return { reason: 'stacking-failed' };
    }
    try {
      const readLuma = createLumaReader();
      const { sharpness } = measureEdgeSharpness(
        readLuma,
        picture,
        reserve[0].quad ?? quadFromSize(picture),
      );
      await breathe();
      const wanted = measureEdgeSharpness(
        readLuma,
        best.frame,
        best.quad ?? quadFromSize(best.frame),
      );
      // Noise falls with the square root of the frames, so this is one frame's.
      const isNoisy =
        reading.noise * Math.sqrt(reading.frameCount) > NOISY_FRAME;
      const least = isNoisy ? MIN_NOISY_STACK_SHARPNESS : MIN_STACK_SHARPNESS;
      if (sharpness >= wanted.sharpness * least) {
        return picture;
      }
      picture.close();
      return { reason: 'less-sharp' };
    } catch (error) {
      picture.close();
      report('compare', error);
      return { reason: 'stacking-failed' };
    }
  };

  const conclude = async (
    stopReason: StopReason,
  ): Promise<Result<CaptureResult, 'capture-failed' | 'aborted'>> => {
    // A waiting frame is hardly sharper than the reference, or it would have replaced it.
    const best = sharpestOf(
      reading.frameCount >= minStacked && isMerging()
        ? reserve
        : [...reserve, ...waiting],
    );
    if (!best) {
      return fail('capture-failed', 'there was no usable frame');
    }
    // Nothing is added any more, so the memory is better used for the result.
    waiting.filter((entry) => entry !== best).forEach(dropFromWaiting);
    const outcome = isStacking
      ? await readStack(best)
      : { reason: 'requested' as const };
    if (signal.aborted) {
      if (!('reason' in outcome)) {
        outcome.close();
      }
      return fail('aborted');
    }
    if (!('reason' in outcome)) {
      const { frameCount, noise } = reading;
      const origin: CaptureOrigin = {
        strategy: 'stacked',
        frameCount,
        stopReason,
        noise,
      };
      const { quad } = reserve[0];
      return succeed({ frame: outcome, origin, ...(quad && { quad }) });
    }
    closeAll(best.frame);
    const noise = singleNoise();
    return succeed({
      frame: best.frame,
      ...(best.quad && { quad: best.quad }),
      origin: {
        strategy: 'sharpest',
        frameCount: 1,
        stopReason,
        reason: outcome.reason,
        ...(noise !== undefined && { noise }),
      },
    });
  };

  /** Waits until the person need not hold still any more, and says why. */
  const waitForFrames = async ({
    timeLimit,
    waited = 0,
  }: FinishOptions): Promise<StopReason> => {
    const start = performance.now() - waited;
    for (;;) {
      const enough = enoughBecause();
      if (enough || signal.aborted) {
        return enough ?? 'time-up';
      }
      const isEmpty = waiting.length + reserve.length === 0;
      const limit =
        timeLimit ?? (isNoisy() ? settings.noisyTimeLimit : settings.timeLimit);
      const left =
        start +
        (isEmpty && timeLimit === undefined
          ? Math.max(limit, FIRST_FRAME_LIMIT)
          : limit) -
        performance.now();
      if (left <= 0) {
        return 'time-up';
      }
      if (!isEmpty && isOutOfReach(left)) {
        return 'out-of-reach';
      }
      // A timer may fire a little early, so each round sets its own.
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((resolve) => {
        wake = resolve;
        // Longer waits would overflow and fire at once.
        timer = setTimeout(resolve, Math.min(Math.ceil(left), 2 ** 31 - 1));
      });
      clearTimeout(timer);
    }
  };

  const finish: Collector['finish'] = async (
    { signal: outer },
    options = {},
  ) => {
    if (phase === 'finishing') {
      throw new Error('stillscan: a collector can only be finished once');
    }
    if (phase === 'over' || outer.aborted) {
      discard();
      return fail('aborted');
    }
    phase = 'finishing';
    outer.addEventListener('abort', discard, { once: true });
    try {
      const stopReason = await waitForFrames(options);
      isTaken = true;
      if (!signal.aborted) {
        options.onTaken?.();
      }
      await intake;
      // Frames that were taken in time still count, as far as they fit into a short while.
      mergeUntil = performance.now() + MERGE_AFTER;
      startWork();
      await work;
      if (signal.aborted) {
        return fail('aborted');
      }
      return await conclude(stopReason);
    } finally {
      outer.removeEventListener('abort', discard);
      closeAll();
    }
  };

  return {
    offer: async (frame, quad) => {
      // With very large frames there is only room for one besides the reference.
      const hasRoom = countAtHand() < maxFrames;
      if (phase === 'over' || isTaken || intake || !hasRoom) {
        frame.close();
        return;
      }
      const run = async (): Promise<void> => {
        try {
          await examine(frame, quad);
        } finally {
          intake = undefined;
        }
      };
      intake = run();
      await intake;
    },
    finish,
    discard,
  };
};
