import type { QuarterTurn } from '@stillscan/core';

/** How a picture has to be turned clockwise until it is upright. */
export type Turn = 0 | QuarterTurn;

/** Side of the tiny pictures that are compared, in pixels. */
export const LOOK_SIZE = 32;

/**
 * What the video element shows and what the frame holds, at the same moment:
 * brightness from 0 to 255, both squeezed into a square of `LOOK_SIZE`, so
 * that a quarter turn is only another order of the same places.
 */
export interface TwoLooks {
  readonly shown: ArrayLike<number>;
  readonly held: ArrayLike<number>;
}

/** How a frame has to be turned, and how clearly that could be seen. */
export interface FoundTurn {
  readonly turn: Turn;
  /** Typical difference from what is shown, in steps of brightness: turned like this, and turned the next best way. */
  readonly difference: number;
  readonly otherDifference: number;
}

/** The next best way has to differ by this many steps of brightness. Less is rounding, or an even picture. */
const MIN_DIFFERENCE = 1;

/** The right way differs by less than this share of the next best. Both are the same picture, so it is next to nothing. */
const MAX_SHARE = 0.4;

/** Where a place of the upright picture lies in the picture as it is held. */
const placeOf = (x: number, y: number, turn: Turn): number => {
  const last = LOOK_SIZE - 1;
  switch (turn) {
    case 0:
      return y * LOOK_SIZE + x;
    case 90:
      return (last - x) * LOOK_SIZE + y;
    case 180:
      return (last - y) * LOOK_SIZE + last - x;
    case 270:
      return x * LOOK_SIZE + last - y;
  }
};

const meanOf = (values: ArrayLike<number>): number =>
  (Array.prototype.reduce.call(
    values,
    (sum, value) => (sum as number) + (value as number),
    0,
  ) as number) / values.length;

/**
 * Finds out how a frame lies by comparing it with what the video element
 * shows. Answers nothing when several ways fit about as well, as with a blank
 * wall or a dark picture, or when none fits.
 *
 * @param candidates - The turns that the two sizes allow.
 */
export const compareTurns = (
  { shown, held }: TwoLooks,
  candidates: readonly Turn[],
): FoundTurn | undefined => {
  // The two may come through different colour conversions, which move all values.
  const shift = meanOf(held) - meanOf(shown);
  const [best, next] = candidates
    .map((turn) => {
      let sum = 0;
      for (let y = 0; y < LOOK_SIZE; y++) {
        for (let x = 0; x < LOOK_SIZE; x++) {
          const difference =
            held[placeOf(x, y, turn)] - shift - shown[y * LOOK_SIZE + x];
          sum += difference * difference;
        }
      }
      return { turn, difference: Math.sqrt(sum) / LOOK_SIZE };
    })
    .sort((a, b) => a.difference - b.difference);
  return next.difference >= MIN_DIFFERENCE &&
    best.difference <= next.difference * MAX_SHARE
    ? { ...best, otherDifference: next.difference }
    : undefined;
};
