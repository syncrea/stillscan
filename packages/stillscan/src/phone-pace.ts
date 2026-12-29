/**
 * Finds out whether this phone is slow, from how long it takes to look for
 * the page. On a Galaxy S22 that is 0.4 s, on a Pixel 10 Pro XL 0.12 s and on
 * an iPhone 13 Pro 0.1 s.
 */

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

/** Only for tests, which play several phones on one page. */
export const forgetPace = (): void => {
  isSlow = false;
  latest = [];
};
