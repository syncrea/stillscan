import {
  createPlaneReader,
  fail,
  quadArea,
  quadFromSize,
  succeed,
  type CameraPlanes,
  type Frame,
  type FrameScore,
  type ScoreInput,
  type ScoreStage,
} from '@stillscan/core';
import { readFailure } from './failure';
import { pageArea } from './crop';
import { createLumaReader, readFromPlanes } from './luma';
import { measureMovement, type PageProfiles } from './movement';
import { measureSampledSharpness, type SampledReading } from './sharpness';

/**
 * Milliseconds a frame is taken to be exposed when nobody knows better. That
 * is what the measured phone took in dim light. In good light it is shorter,
 * but browsers do not tell: a steady hand never notices the difference.
 */
const ASSUMED_EXPOSURE = 30;

/** Milliseconds between two frames after which their distance says nothing about how fast the page moves now. */
const MAX_GAP = 600;

export interface ScoreStageOptions {
  /**
   * Called with the page's part of a camera frame while it is in memory, for
   * whoever else wants to look at it. Gone when the function returns.
   */
  readonly onPlanes?: (
    frame: Frame,
    planes: CameraPlanes,
    score: FrameScore,
  ) => void;
}

/**
 * The built-in score stage: sharpness inside the page, on the CPU.
 *
 * Noise is measured on the blank parts of the page and taken off, so a noisy
 * frame does not pass for a sharp one. A camera frame is read directly from
 * its brightness plane where the browser allows it, anything else through a
 * canvas.
 *
 * It remembers a few kilobytes of the frame before, to tell how fast the page
 * moves. So it wants the frames in the order they were taken.
 */
export const createScoreStage = ({
  onPlanes,
}: ScoreStageOptions = {}): ScoreStage => {
  const read = createLumaReader();
  const readPlanes = createPlaneReader();
  let before:
    { readonly timestamp: number; readonly profiles: PageProfiles } | undefined;

  /** What the reading says, and how far the page moved during the exposure. */
  const judge = (
    { profiles, ...reading }: SampledReading,
    { frame, quad, exposureTime = ASSUMED_EXPOSURE }: ScoreInput,
  ): FrameScore => {
    const { timestamp } = frame;
    const gap = timestamp - (before?.timestamp ?? -Infinity);
    const moved =
      before && gap > 0 && gap <= MAX_GAP
        ? measureMovement(before.profiles, profiles)
        : undefined;
    before = { timestamp, profiles };
    return {
      ...reading,
      ...(moved !== undefined && {
        blur:
          ((moved / gap) * exposureTime) /
          Math.sqrt(quadArea(quad ?? quadFromSize(frame))),
      }),
    };
  };

  return async (input, { signal }) => {
    const { frame, quad } = input;
    if (signal.aborted) {
      return fail('aborted');
    }
    try {
      const planes = await readPlanes(
        frame,
        pageArea(quad ?? quadFromSize(frame), frame),
      );
      if (signal.aborted) {
        return fail('aborted');
      }
      if (!planes) {
        return succeed(
          judge(measureSampledSharpness(read, frame, quad), input),
        );
      }
      const score = judge(
        measureSampledSharpness(readFromPlanes(planes), frame, quad),
        input,
      );
      onPlanes?.(frame, planes, score);
      return succeed(score);
    } catch (error) {
      return readFailure(error);
    }
  };
};
