/**
 * Finds out whether this phone is slow, from how long it takes to look for
 * the page. On a Galaxy S22 that is 0.4 s, on a Pixel 10 Pro XL 0.12 s and on
 * an iPhone 13 Pro 0.1 s.
 */

import type { CaptureOrigin } from '@stillscan/core';
import type { CaptureStep } from './options';

/** Looks that count. The middle one decides, so that single slow ones, as while a page is made, do not. */
const LOOKS = 5;

/** Milliseconds. Well above what fast phones take at their busiest. */
const SLOW_LOOK = 350;

/** It outlives the scanner, because the next one runs on the same phone. */
let isSlow = false;
let latest: readonly number[] = [];

export const isSlowPhone = (): boolean => isSlow;

/**
 * Takes in how long one look took.
 *
 * @returns Whether this one showed that the phone is slow. Only once: it stays slow.
 */
export const measurePace = (milliseconds: number): boolean => {
  if (isSlow) {
    return false;
  }
  latest = [...latest.slice(1 - LOOKS), milliseconds];
  const middle = [...latest].sort((a, b) => a - b)[LOOKS >> 1] ?? 0;
  isSlow = latest.length === LOOKS && middle > SLOW_LOOK;
  return isSlow;
};

/**
 * Milliseconds that people hold still in the dark where merging takes long. A
 * merge there takes about a second, and the smallest stack needs two.
 */
export const SPARING_NOISY_LIMIT = 3000;

/** Milliseconds for one merge from which two do not fit into `noisyTimeLimit`. */
const SLOW_MERGE = 750;

let isMergeSlow = false;

/** Whether merging is only worth its time here when it changes a lot. */
export const isMergingSlow = (): boolean => isMergeSlow || isSlow;

/**
 * Takes in a capture that wanted a stack. When none came about because the
 * merges took too long, the next ones need not try.
 *
 * @returns Whether this one showed that merging is slow. Only once.
 */
export const measureMerging = (
  origin: CaptureOrigin,
  timeline: readonly Pick<CaptureStep, 'step' | 'duration'>[],
): boolean => {
  if (
    isMergingSlow() ||
    origin.strategy === 'stacked' ||
    origin.reason !== 'too-few-sharp' ||
    !timeline.some(
      ({ step, duration }) => step === 'merge' && duration > SLOW_MERGE,
    )
  ) {
    return false;
  }
  isMergeSlow = true;
  return true;
};

/** Only for tests, which play several phones on one page. */
export const forgetPace = (): void => {
  isSlow = isMergeSlow = false;
  latest = [];
};
