import type { Rect, Size } from '@stillscan/core';
import { LUMA_WHITE, type Luma } from './luma';

/** Brightness along one direction in one quarter of a page, averaged across it. */
interface Profile {
  /** Place of the first value, in steps from the frame's edge. */
  readonly start: number;
  readonly values: Float32Array;
}

/** What is remembered of a frame to find out how far the next one moved: a few kilobytes. */
export interface PageProfiles {
  /** Pixels per value of a profile. */
  readonly step: number;
  /** Long side of the page, in pixels. */
  readonly length: number;
  /** Quarters: top left, top right, bottom left, bottom right. */
  readonly across: readonly Profile[];
  readonly down: readonly Profile[];
}

/**
 * Values along the long side of a picture. On an A4 page that fills most of it
 * these are about four per millimetre, and a fraction of one can be told. It
 * goes by the picture, because the page's size differs a little each time.
 */
const VALUES = 1300;

/** Largest movement that is looked for, as a share of the page's long side: 12 mm on A4. */
const RANGE = 0.04;

/** Length over which a step in the brightness is looked at, in values. Print is about this large. */
const REACH = 3;

/** From this correlation on, two profiles show the same. Moved pages reached 0.7 and more in simulations. */
const MIN_CORRELATION = 0.6;

/** Steps in the brightness that a quarter needs to be of use, as a share of white (standard deviation). Blank paper has less. */
const MIN_STRUCTURE = 0.004;

interface Part {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/** Averages the rows from `top` to `bottom` into values that start at multiples of `step` in the frame. */
const profileOf = (
  { width, data }: Luma,
  { top, bottom, left, right }: Part,
  offset: number,
  step: number,
): Profile => {
  const start = Math.ceil((offset + left) / step);
  const length = Math.max(Math.floor((offset + right) / step) - start, 0);
  const values = new Float32Array(length);
  const first = start * step - offset;
  for (let y = top; y < bottom; y++) {
    let i = y * width + first;
    for (let v = 0; v < length; v++) {
      let sum = 0;
      for (let s = 0; s < step; s++, i++) {
        sum += data[i];
      }
      values[v] += sum;
    }
  }
  const scale = 1 / (Math.max(bottom - top, 1) * step * LUMA_WHITE);
  return { start, values: values.map((value) => value * scale) };
};

/** Where the brightness changes. The light itself, which differs from frame to frame, drops out. */
const changesOf = ({ start, values }: Profile): Profile => {
  const sums = new Float64Array(values.length + 1);
  values.forEach((value, i) => {
    sums[i + 1] = sums[i] + value;
  });
  const length = Math.max(values.length - 2 * REACH, 0);
  return {
    start: start + REACH,
    values: Float32Array.from(
      { length },
      (_, i) => (sums[i + 2 * REACH] - 2 * sums[i + REACH] + sums[i]) / REACH,
    ),
  };
};

/** The four quarters of lines that run along the picture's rows. */
const quartersOf = (
  lines: Luma,
  offset: number,
  step: number,
): readonly Profile[] => {
  const [middleX, middleY] = [lines.width >> 1, lines.height >> 1];
  return [
    { top: 0, bottom: middleY, left: 0, right: middleX },
    { top: 0, bottom: middleY, left: middleX, right: lines.width },
    { top: middleY, bottom: lines.height, left: 0, right: middleX },
    { top: middleY, bottom: lines.height, left: middleX, right: lines.width },
  ].map((part) => changesOf(profileOf(lines, part, offset, step)));
};

/**
 * Takes the profiles of a frame.
 *
 * @param picture - Size of the whole frame.
 * @param area - Where rows and columns come from, in the frame's pixels.
 * @param rows - As wide as the area, with fewer rows.
 * @param transposed - The same with columns, rows and columns swapped.
 */
export const profilePage = (
  picture: Size,
  area: Rect,
  rows: Luma,
  transposed: Luma,
): PageProfiles => {
  const step = Math.max(
    1,
    Math.floor(Math.max(picture.width, picture.height) / VALUES),
  );
  const down = quartersOf(transposed, area.y, step);
  return {
    step,
    length: Math.max(area.width, area.height),
    across: quartersOf(rows, area.x, step),
    // Its rows are the page's columns, so its second quarter is the third one.
    down: [down[0], down[2], down[1], down[3]],
  };
};

const hasStructure = ({ values }: Profile): boolean =>
  values.length > 0 &&
  Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length) >=
    MIN_STRUCTURE;

/** How far `to` is shifted against `from`, in values. `lost` when it is nowhere in reach, nothing when there is nothing to see. */
const shiftBetween = (
  from: Profile,
  to: Profile,
  range: number,
): number | 'lost' | undefined => {
  if (!hasStructure(from) || !hasStructure(to)) {
    return undefined;
  }
  const offset = from.start - to.start;
  const scores = Array.from({ length: 2 * range + 1 }, (_, index) => {
    const shift = offset + index - range;
    const first = Math.max(0, -shift);
    const end = Math.min(from.values.length, to.values.length - shift);
    let [both, a, b] = [0, 0, 0];
    for (let i = first; i < end; i++) {
      const [x, y] = [from.values[i], to.values[i + shift]];
      both += x * y;
      a += x * x;
      b += y * y;
    }
    return a > 0 && b > 0 ? both / Math.sqrt(a * b) : 0;
  });
  const best = scores.reduce(
    (found, score, i) => (score > scores[found] ? i : found),
    0,
  );
  if (
    scores[best] < MIN_CORRELATION ||
    best === 0 ||
    best === scores.length - 1
  ) {
    return 'lost';
  }
  const [before, peak, after] = scores.slice(best - 1, best + 2);
  const bend = before - 2 * peak + after;
  return best - range + (bend < 0 ? (before - after) / (2 * bend) : 0);
};

/**
 * How far the page moved between two frames, in pixels: the mean over its
 * quarters, so that a turn or a step closer counts as well. It compares where
 * the rows and columns are bright and dark, which costs next to nothing, since
 * they were read for the sharpness anyway.
 *
 * On simulated pages it was mostly less than 0.1 mm off (`docs/benchmark.md`).
 * Movements beyond its reach come out as that reach.
 *
 * @returns Nothing when there is too little on the page to tell.
 */
export const measureMovement = (
  from: PageProfiles,
  to: PageProfiles,
): number | undefined => {
  if (from.step !== to.step) {
    return undefined;
  }
  const range = Math.max(Math.round((from.length * RANGE) / from.step), 1);
  const shiftsOf = (
    a: readonly Profile[],
    b: readonly Profile[],
  ): readonly (number | 'lost' | undefined)[] =>
    a.map((profile, i) => shiftBetween(profile, b[i], range));
  const across = shiftsOf(from.across, to.across);
  const down = shiftsOf(from.down, to.down);
  const known = [...across, ...down].filter((shift) => shift !== undefined);
  if (known.length === 0) {
    return undefined;
  }
  const found = known.filter((shift) => shift !== 'lost');
  if (found.length < known.length / 2) {
    return range * to.step;
  }
  const meanSquare = (
    shifts: readonly (number | 'lost' | undefined)[],
  ): number => {
    const numbers = shifts.filter((shift) => typeof shift === 'number');
    return numbers.length > 0
      ? numbers.reduce((sum, shift) => sum + shift * shift, 0) / numbers.length
      : 0;
  };
  return Math.sqrt(meanSquare(across) + meanSquare(down)) * to.step;
};
