import {
  DEFAULT_CAPTURE_SETTINGS,
  fail,
  succeed,
  type Alignment,
  type CaptureResult,
  type CaptureSettings,
  type FallbackReason,
  type Frame,
  type Quad,
  type Rect,
  type Result,
  type StageContext,
  type Stages,
} from '@stillscan/core';
import {
  createBurstBuffer,
  type BurstBuffer,
  type ScoredFrame,
} from './burst-buffer';
import { cropFrame, pageArea, quadInArea } from './crop';
import { createLumaReader, type LumaReader } from './luma';
import { measureEdgeSharpness } from './sharpness';

/** Frames less sharp than this share of the best one would only blur the stack. */
export const MIN_RELATIVE_SHARPNESS = 0.85;

/** A stack may lose this much edge sharpness against the best frame, because it gains more from less noise. */
export const MIN_STACK_SHARPNESS = 0.85;

/** Something that went wrong without spoiling the capture. For a developer's log. */
export interface CaptureProblem {
  readonly step: 'source' | 'crop' | 'score' | 'align' | 'fuse' | 'compare';
  readonly detail: string;
}

export interface CaptureInput {
  /**
   * The burst. The capture takes over and closes every frame. It asks for the
   * next frame only when it is done with the last, so a live source should
   * answer with the newest picture instead of queueing old ones. The burst
   * ends after `maxFrames` or when the source ends.
   */
  readonly frames: Iterable<Frame> | AsyncIterable<Frame>;
  /** The page, in pixels of the first frame. Without it the whole picture is used. */
  readonly quad?: Quad;
  readonly settings?: Partial<CaptureSettings>;
  readonly stages: Pick<Stages, 'score' | 'align' | 'fuse'>;
  readonly onProblem?: (problem: CaptureProblem) => void;
}

type Report = (step: CaptureProblem['step'], error: unknown) => void;

/**
 * Runs a stage. A replaced stage may break its contract and throw; that must
 * not cost the picture, so it becomes a reported problem like any failure.
 */
const attempt = async <T>(
  step: CaptureProblem['step'],
  run: () => Promise<Result<T>>,
  report: Report,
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

/** Gets the next frame, or nothing when the burst ends or is aborted. A frame that arrives after an abort is closed. */
const nextFrame = async (
  iterator: Iterator<Frame> | AsyncIterator<Frame>,
  signal: AbortSignal,
): Promise<Frame | undefined> => {
  const next = Promise.resolve(iterator.next()).then((result) =>
    result.done ? undefined : result.value,
  );
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<undefined>((resolve) => {
    onAbort = () => resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    // The source itself may have aborted while it was asked.
    if (signal.aborted) {
      resolve(undefined);
    }
  });
  try {
    const frame = await Promise.race([next, aborted]);
    if (signal.aborted) {
      const closeLate = async (): Promise<void> => {
        try {
          (await next)?.close();
        } catch {
          // Nobody waits for this frame any more, so its failure tells nobody anything.
        }
      };
      void closeLate();
      return undefined;
    }
    return frame;
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
};

interface Collected {
  /** The page in the kept frames' pixels. */
  readonly quad?: Quad;
}

const collect = async (
  { frames, quad, stages }: CaptureInput,
  { maxFrames }: CaptureSettings,
  buffer: BurstBuffer,
  context: StageContext,
  report: Report,
): Promise<Collected> => {
  const iterator =
    Symbol.asyncIterator in frames
      ? frames[Symbol.asyncIterator]()
      : frames[Symbol.iterator]();
  const { signal } = context;
  let area: Rect | undefined;
  let size: string | undefined;
  let pageQuad: Quad | undefined;
  try {
    for (let count = 0; count < maxFrames && !signal.aborted; count++) {
      const frame = await nextFrame(iterator, signal);
      if (!frame) {
        break;
      }
      const frameSize = `${frame.width} x ${frame.height}`;
      size ??= frameSize;
      if (frameSize !== size) {
        // The phone was turned. Such a frame cannot be compared with the others.
        frame.close();
        report('source', `${frameSize} after ${size}`);
        continue;
      }
      area ??= quad
        ? pageArea(quad, frame)
        : { x: 0, y: 0, width: frame.width, height: frame.height };
      pageQuad ??= quad && quadInArea(quad, area);
      let kept: Frame;
      try {
        kept = await cropFrame(frame, area);
      } catch (error) {
        report('crop', error);
        continue;
      }
      const score = await attempt(
        'score',
        () =>
          stages.score(
            { frame: kept, ...(pageQuad && { quad: pageQuad }) },
            context,
          ),
        report,
      );
      buffer.add(kept, score);
    }
  } catch (error) {
    // The camera ended. What arrived before is still a burst.
    report('source', error);
  } finally {
    try {
      // Not awaited: a source that hangs must not hold up the picture.
      void Promise.resolve(iterator.return?.()).catch((error: unknown) =>
        report('source', error),
      );
    } catch (error) {
      report('source', error);
    }
  }
  return pageQuad ? { quad: pageQuad } : {};
};

/** What came of trying to stack: a new frame, or why there is none. */
type StackOutcome =
  | { readonly frame: Frame; readonly frameCount: number }
  | { readonly reason: FallbackReason };

/** Whether the stack kept the edges of the best frame. */
const isSharpEnough = (
  read: LumaReader,
  stack: Frame,
  reference: Frame,
  quad: Quad | undefined,
): boolean =>
  measureEdgeSharpness(read, stack, quad).sharpness >=
  MIN_STACK_SHARPNESS * measureEdgeSharpness(read, reference, quad).sharpness;

/** Borrows the frames. */
const stackFrames = async (
  [best, ...others]: readonly ScoredFrame[],
  quad: Quad | undefined,
  { minStacked }: CaptureSettings,
  { align, fuse }: CaptureInput['stages'],
  context: StageContext,
  report: Report,
): Promise<StackOutcome> => {
  const { score } = best;
  if (!score) {
    return { reason: 'stacking-failed' };
  }
  const reference = best.frame;
  const sharp = others
    .filter(
      (other) =>
        (other.score?.sharpness ?? -1) >=
        MIN_RELATIVE_SHARPNESS * score.sharpness,
    )
    .map(({ frame }) => frame);
  // A stack of one is no stack, whatever the settings say.
  const minOthers = Math.max(minStacked - 1, 1);
  if (sharp.length < minOthers) {
    return { reason: 'too-few-sharp' };
  }
  const alignments: readonly Alignment[] | undefined = await attempt(
    'align',
    () => align({ reference, frames: sharp, ...(quad && { quad }) }, context),
    report,
  );
  if (!alignments) {
    return { reason: 'stacking-failed' };
  }
  const aligned = sharp.flatMap((frame, i) => {
    const alignment = alignments[i];
    return alignment?.aligned
      ? [{ frame, referenceToFrame: alignment.referenceToFrame }]
      : [];
  });
  if (aligned.length < minOthers) {
    return { reason: 'too-few-aligned' };
  }
  const stack = await attempt(
    'fuse',
    () => fuse({ reference, frames: aligned }, context),
    report,
  );
  if (!stack) {
    return { reason: 'stacking-failed' };
  }
  try {
    if (isSharpEnough(createLumaReader(), stack, reference, quad)) {
      return { frame: stack, frameCount: aligned.length + 1 };
    }
    stack.close();
    return { reason: 'less-sharp' };
  } catch (error) {
    stack.close();
    report('compare', error);
    return { reason: 'stacking-failed' };
  }
};

/**
 * Turns a burst into one picture: collects the sharpest frames, aligns and
 * merges them, and returns the merged picture only when it is worth it.
 * Otherwise the result is the sharpest frame, with the reason.
 *
 * Whatever goes wrong with a stage or the source, one usable frame is enough
 * for a success. It fails with `capture-failed` when there is none, and with
 * `aborted` when the signal says so. All frames but the returned one are
 * closed. The result is cropped to the page and some room around it; its
 * `origin` says where that is in the full picture.
 */
export const captureBurst = async (
  input: CaptureInput,
  context: StageContext,
): Promise<Result<CaptureResult, 'capture-failed' | 'aborted'>> => {
  const settings = { ...DEFAULT_CAPTURE_SETTINGS, ...input.settings };
  const { signal } = context;
  const report: Report = (step, error) => {
    // An abort makes everything fail. That is not a problem worth logging.
    if (!signal.aborted) {
      input.onProblem?.({ step, detail: String(error) });
    }
  };
  const buffer = createBurstBuffer(settings);
  const { quad } = await collect(input, settings, buffer, context, report);
  const kept = buffer.take();
  let returned: Frame | undefined;
  try {
    if (signal.aborted) {
      return fail('aborted');
    }
    if (kept.length === 0) {
      return fail('capture-failed', 'the burst has no usable frame');
    }
    const outcome: StackOutcome =
      settings.strategy === 'sharpest'
        ? { reason: 'requested' }
        : await stackFrames(
            kept,
            quad,
            settings,
            input.stages,
            context,
            report,
          );
    if (signal.aborted) {
      if ('frame' in outcome) {
        outcome.frame.close();
      }
      return fail('aborted');
    }
    if ('frame' in outcome) {
      const { frame, frameCount } = outcome;
      return succeed({ frame, origin: { strategy: 'stacked', frameCount } });
    }
    returned = kept[0].frame;
    return succeed({
      frame: returned,
      origin: {
        strategy: 'sharpest',
        frameCount: 1,
        reason: outcome.reason,
      },
    });
  } finally {
    kept.forEach(({ frame }) => {
      if (frame !== returned) {
        frame.close();
      }
    });
  }
};
