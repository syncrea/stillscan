import { fail, succeed, type ScoreStage } from '@stillscan/core';
import { readFailure } from './failure';
import { createLumaReader } from './luma';
import { measureSampledSharpness } from './sharpness';

/**
 * The built-in score stage: sharpness inside the page, on the CPU.
 *
 * Noise is measured on the blank parts of the page and taken off, so a noisy
 * frame does not pass for a sharp one.
 */
export const createScoreStage = (): ScoreStage => {
  const read = createLumaReader();
  return async ({ frame, quad }, { signal }) => {
    if (signal.aborted) {
      return fail('aborted');
    }
    try {
      return succeed(measureSampledSharpness(read, frame, quad));
    } catch (error) {
      return readFailure(error);
    }
  };
};
