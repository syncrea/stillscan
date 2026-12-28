import {
  createPlaneReader,
  fail,
  quadFromSize,
  succeed,
  type CameraPlanes,
  type Frame,
  type FrameScore,
  type ScoreStage,
} from '@stillscan/core';
import { readFailure } from './failure';
import { pageArea } from './crop';
import { createLumaReader, readFromPlanes } from './luma';
import { measureSampledSharpness } from './sharpness';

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
 */
export const createScoreStage = ({
  onPlanes,
}: ScoreStageOptions = {}): ScoreStage => {
  const read = createLumaReader();
  const readPlanes = createPlaneReader();
  return async ({ frame, quad }, { signal }) => {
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
        return succeed(measureSampledSharpness(read, frame, quad));
      }
      const score = measureSampledSharpness(
        readFromPlanes(planes),
        frame,
        quad,
      );
      onPlanes?.(frame, planes, score);
      return succeed(score);
    } catch (error) {
      return readFailure(error);
    }
  };
};
