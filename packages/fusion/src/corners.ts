import type { Point } from '@stillscan/core';
import type { Luma } from './luma';

export interface CornerOptions {
  readonly maxCorners: number;
  /** Tells whether a position in the level may be used. */
  readonly isAllowed: (x: number, y: number) => boolean;
  /** Pixels to keep away from the border. */
  readonly border: number;
}

/** At most one corner per square of this side. */
const CELL = 8;
/** Corners are first spread over squares of this many cells per side. */
const GROUP = 4;
/** Pixels around a position whose slopes count, on each side. */
const RADIUS = 3;

/** Sums over a square window, from running sums, so the window's size costs nothing. */
const boxSum = (
  values: Float32Array,
  width: number,
  height: number,
): Float32Array => {
  const output = new Float32Array(values.length);
  const columns = new Float64Array(width);
  const size = 2 * RADIUS + 1;
  for (let y = 0; y < height; y++) {
    const entering = y * width;
    const leaving = (y - size) * width;
    for (let x = 0; x < width; x++) {
      columns[x] +=
        values[entering + x] - (leaving >= 0 ? values[leaving + x] : 0);
    }
    if (y < size - 1) {
      continue;
    }
    const out = (y - RADIUS) * width;
    let sum = 0;
    for (let x = 0; x < width; x++) {
      sum += columns[x] - (x >= size ? columns[x - size] : 0);
      if (x >= size - 1) {
        output[out + x - RADIUS] = sum;
      }
    }
  }
  return output;
};

interface Candidate extends Point {
  readonly strength: number;
}

/**
 * How strongly the picture changes in the direction where it changes least
 * (Shi and Tomasi). It is high at corners and low along a line, where a
 * position could slide without anybody noticing.
 */
const cornerStrength = ({ width, height, data }: Luma): Float32Array => {
  const xx = new Float32Array(data.length);
  const xy = new Float32Array(data.length);
  const yy = new Float32Array(data.length);
  for (let y = 1; y < height - 1; y++) {
    for (let i = y * width + 1; i < (y + 1) * width - 1; i++) {
      const dx = data[i + 1] - data[i - 1];
      const dy = data[i + width] - data[i - width];
      xx[i] = dx * dx;
      xy[i] = dx * dy;
      yy[i] = dy * dy;
    }
  }
  const [sxx, sxy, syy] = [xx, xy, yy].map((v) => boxSum(v, width, height));
  for (let i = 0; i < data.length; i++) {
    const half = (sxx[i] - syy[i]) / 2;
    sxx[i] = (sxx[i] + syy[i]) / 2 - Math.sqrt(half * half + sxy[i] * sxy[i]);
  }
  return sxx;
};

/**
 * Finds places that can be recognised in another frame, strongest first
 * within each part of the page, and spread over all of it: a full corner of
 * text must not outvote the rest of the page.
 *
 * @returns Pixel centres in the level's own pixels.
 */
export const findCorners = (
  level: Luma,
  { maxCorners, isAllowed, border }: CornerOptions,
): readonly Point[] => {
  const { width, height } = level;
  const strength = cornerStrength(level);
  const candidates: Candidate[] = [];
  const groups = new Map<number, Candidate[]>();
  const right = width - border;
  const bottom = height - border;
  for (let top = border; top < bottom; top += CELL) {
    for (let left = border; left < right; left += CELL) {
      let best = -1;
      let bestAt = 0;
      for (let y = top; y < Math.min(top + CELL, bottom); y++) {
        for (let x = left; x < Math.min(left + CELL, right); x++) {
          const i = y * width + x;
          if (strength[i] > best) {
            best = strength[i];
            bestAt = i;
          }
        }
      }
      const x = (bestAt % width) + 0.5;
      const y = Math.floor(bestAt / width) + 0.5;
      if (isAllowed(x, y)) {
        const candidate = { x, y, strength: best };
        candidates.push(candidate);
        const size = CELL * GROUP;
        const key = Math.floor(top / size) * width + Math.floor(left / size);
        const group = groups.get(key);
        if (group) {
          group.push(candidate);
        } else {
          groups.set(key, [candidate]);
        }
      }
    }
  }
  if (candidates.length === 0) {
    return [];
  }
  // Most cells of a page are blank, so the weak ones tell how strong noise is.
  const sorted = candidates.map((c) => c.strength).sort((a, b) => a - b);
  const quiet = sorted[Math.floor(sorted.length * 0.2)];
  const strong = sorted[Math.floor(sorted.length * 0.98)];
  const threshold = Math.max(Math.min(quiet * 5, strong * 0.2), strong * 0.02);
  return [...groups.values()]
    .flatMap((group) =>
      group
        .filter((c) => c.strength > threshold)
        .sort((a, b) => b.strength - a.strength)
        .map((candidate, rank) => ({ candidate, rank })),
    )
    .sort(
      (a, b) => a.rank - b.rank || b.candidate.strength - a.candidate.strength,
    )
    .slice(0, maxCorners)
    .map(({ candidate: { x, y } }) => ({ x, y }));
};
