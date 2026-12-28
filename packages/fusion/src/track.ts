import { applyHomography, type Homography, type Point } from '@stillscan/core';
import type { Luma } from './luma';
import type { Pyramid } from './pyramid';

/** Pixels around a point that are compared, on each side. */
const RADIUS = 7;
const SIDE = 2 * RADIUS + 1;
const AREA = SIDE * SIDE;
const MAX_STEPS = 12;
/** A step shorter than this ends the search, in pixels of the level. */
const PRECISION = 0.01;

/** Distance from the border, in pixels of a level, at which a point can still be tracked. */
export const TRACK_BORDER = RADIUS + 5;

/** Room for the search in a window of the frame, on each side, before a new window is cut out. */
const SLACK = 2;
const WINDOW = SIDE + 1 + 2 * SLACK;
/** Side of a point's surroundings in the reference: one more pixel on each side for slopes, one for positions between pixels. */
const TEMPLATE = SIDE + 3;

const smoothRows = new Float32Array((WINDOW + 4) * WINDOW);

/**
 * Cuts out a square and blurs it a little (1 4 6 4 1 in both directions).
 * That makes positions between pixels exact and helps when one frame is
 * blurrier than the other. Doing it only around the points is far cheaper
 * than for the whole picture.
 *
 * @returns Whether the square lies inside the picture.
 */
const cutSmooth = (
  { width, height, data }: Luma,
  left: number,
  top: number,
  size: number,
  output: Float32Array,
): boolean => {
  if (
    !(left >= 2 && top >= 2 && left + size + 2 <= width) ||
    top + size + 2 > height
  ) {
    return false;
  }
  for (let y = 0; y < size + 4; y++) {
    let i = (top - 2 + y) * width + left;
    const end = (y + 1) * size;
    for (let o = y * size; o < end; o++, i++) {
      smoothRows[o] =
        data[i - 2] +
        data[i + 2] +
        4 * (data[i - 1] + data[i + 1]) +
        6 * data[i];
    }
  }
  smoothColumns(size, output);
  return true;
};

const smoothColumns = (size: number, output: Float32Array): void => {
  for (let o = 0; o < size * size; o++) {
    output[o] =
      (smoothRows[o] +
        smoothRows[o + 4 * size] +
        4 * (smoothRows[o + size] + smoothRows[o + 3 * size]) +
        6 * smoothRows[o + 2 * size]) /
      256;
  }
};

/** How a small step in the reference looks in the frame, around one point: x by x, x by y, y by x, y by y. */
type Warp = readonly [xx: number, xy: number, yx: number, yy: number];

const warpedRow = new Float32Array(WINDOW + 4);

/**
 * The same for a frame that is turned, tilted or nearer: the square is taken
 * out the way the reference shows it. `centre` stays where it is.
 */
const cutWarped = (
  { width, height, data }: Luma,
  [xx, xy, yx, yy]: Warp,
  centre: Point,
  left: number,
  top: number,
  size: number,
  output: Float32Array,
): boolean => {
  const placeOf = (x: number, y: number): Point => {
    const [dx, dy] = [x + 0.5 - centre.x, y + 0.5 - centre.y];
    return {
      x: centre.x + xx * dx + xy * dy - 0.5,
      y: centre.y + yx * dx + yy * dy - 0.5,
    };
  };
  const isInside = [left - 2, left + size + 1].every((x) =>
    [top - 2, top + size + 1].every((y) => {
      const place = placeOf(x, y);
      return (
        place.x >= 0 &&
        place.y >= 0 &&
        place.x < width - 1 &&
        place.y < height - 1
      );
    }),
  );
  if (!isInside) {
    return false;
  }
  for (let y = 0; y < size + 4; y++) {
    let { x: px, y: py } = placeOf(left - 2, top - 2 + y);
    for (let x = 0; x < size + 4; x++, px += xx, py += yx) {
      const [x0, y0] = [px | 0, py | 0];
      const [fx, fy] = [px - x0, py - y0];
      const i = y0 * width + x0;
      const upper = data[i] + (data[i + 1] - data[i]) * fx;
      const lower =
        data[i + width] + (data[i + width + 1] - data[i + width]) * fx;
      warpedRow[x] = upper + (lower - upper) * fy;
    }
    for (let x = 0; x < size; x++) {
      smoothRows[y * size + x] =
        warpedRow[x] +
        warpedRow[x + 4] +
        4 * (warpedRow[x + 1] + warpedRow[x + 3]) +
        6 * warpedRow[x + 2];
    }
  }
  smoothColumns(size, output);
  return true;
};

/** The surroundings of the points in one level of the reference, prepared once for all frames. */
interface Templates {
  /** Brightness minus its mean, `AREA` numbers per point. */
  readonly values: Float32Array;
  readonly slopesX: Float32Array;
  readonly slopesY: Float32Array;
  /** Inverse of the slopes' matrix: xx, xy, yy per point. All zero for a point that cannot be used. */
  readonly inverses: Float64Array;
}

export interface Tracker {
  /**
   * Follows points into another frame.
   *
   * @param guesses - Where the points roughly are, in the frame's level 0.
   *   A point without a guess is skipped.
   * @param levels - The first and the last level to look at.
   * @param mapping - Roughly from the reference to the frame. With it, points
   *   are found again in a page that is turned, tilted or nearer.
   * @returns The places in level 0, or `undefined` for lost points.
   */
  readonly track: (
    frame: Pyramid,
    guesses: readonly (Point | undefined)[],
    levels: { readonly from: number; readonly to: number },
    mapping?: Homography,
  ) => readonly (Point | undefined)[];
}

const prepare = (
  level: Luma,
  points: readonly Point[],
  scale: number,
): Templates => {
  const values = new Float32Array(points.length * AREA);
  const slopesX = new Float32Array(points.length * AREA);
  const slopesY = new Float32Array(points.length * AREA);
  const inverses = new Float64Array(points.length * 3);
  const wide = SIDE + 2;
  const patch = new Float32Array(wide * wide);
  const cut = new Float32Array(TEMPLATE * TEMPLATE);
  points.forEach((point, index) => {
    const left = point.x / scale - 0.5 - RADIUS - 1;
    const top = point.y / scale - 0.5 - RADIUS - 1;
    const [x0, y0] = [Math.floor(left), Math.floor(top)];
    if (!cutSmooth(level, x0, y0, TEMPLATE, cut)) {
      return;
    }
    const [fx, fy] = [left - x0, top - y0];
    for (let y = 0; y < wide; y++) {
      for (let x = 0; x < wide; x++) {
        const i = y * TEMPLATE + x;
        const j = i + TEMPLATE;
        const upper = cut[i] + (cut[i + 1] - cut[i]) * fx;
        const lower = cut[j] + (cut[j + 1] - cut[j]) * fx;
        patch[y * wide + x] = upper + (lower - upper) * fy;
      }
    }
    let [xx, xy, yy, sum] = [0, 0, 0, 0];
    const base = index * AREA;
    for (let y = 0; y < SIDE; y++) {
      for (let x = 0; x < SIDE; x++) {
        const i = (y + 1) * wide + x + 1;
        const dx = (patch[i + 1] - patch[i - 1]) / 2;
        const dy = (patch[i + wide] - patch[i - wide]) / 2;
        const o = base + y * SIDE + x;
        values[o] = patch[i];
        slopesX[o] = dx;
        slopesY[o] = dy;
        sum += patch[i];
        xx += dx * dx;
        xy += dx * dy;
        yy += dy * dy;
      }
    }
    const mean = sum / AREA;
    for (let o = base; o < base + AREA; o++) {
      values[o] -= mean;
    }
    const determinant = xx * yy - xy * xy;
    if (determinant > 1e-6 * (xx + yy) ** 2 && determinant > 0) {
      inverses[index * 3] = yy / determinant;
      inverses[index * 3 + 1] = -xy / determinant;
      inverses[index * 3 + 2] = xx / determinant;
    }
  });
  return { values, slopesX, slopesY, inverses };
};

/** Follows one point within one level. Returns nothing when it leaves the picture or does not settle. */
const follow = (
  level: Luma,
  { values, slopesX, slopesY, inverses }: Templates,
  index: number,
  start: Point,
  warp: Warp | undefined,
  window: Float32Array,
  buffer: Float32Array,
): Point | undefined => {
  const ixx = inverses[index * 3];
  const ixy = inverses[index * 3 + 1];
  const iyy = inverses[index * 3 + 2];
  if (ixx === 0 && iyy === 0) {
    return undefined;
  }
  const base = index * AREA;
  let left = start.x - 0.5 - RADIUS;
  let top = start.y - 0.5 - RADIUS;
  let windowX = NaN;
  let windowY = NaN;
  for (let step = 0; step < MAX_STEPS; step++) {
    let x0 = Math.floor(left) - windowX;
    let y0 = Math.floor(top) - windowY;
    // Also true for the first step, when there is no window yet.
    if (!(x0 >= 0 && y0 >= 0 && x0 <= 2 * SLACK && y0 <= 2 * SLACK)) {
      windowX = Math.floor(left) - SLACK;
      windowY = Math.floor(top) - SLACK;
      const isCut = warp
        ? cutWarped(level, warp, start, windowX, windowY, WINDOW, window)
        : cutSmooth(level, windowX, windowY, WINDOW, window);
      if (!isCut) {
        return undefined;
      }
      x0 = SLACK;
      y0 = SLACK;
    }
    const fx = left - windowX - x0;
    const fy = top - windowY - y0;
    const w00 = (1 - fx) * (1 - fy);
    const w01 = fx * (1 - fy);
    const w10 = (1 - fx) * fy;
    const w11 = fx * fy;
    let sum = 0;
    for (let y = 0; y < SIDE; y++) {
      let i = (y0 + y) * WINDOW + x0;
      const out = y * SIDE;
      for (let x = 0; x < SIDE; x++, i++) {
        const value =
          w00 * window[i] +
          w01 * window[i + 1] +
          w10 * window[i + WINDOW] +
          w11 * window[i + WINDOW + 1];
        buffer[out + x] = value;
        sum += value;
      }
    }
    // Without the mean, a frame that is a little brighter matches as well.
    const mean = sum / AREA;
    let bx = 0;
    let by = 0;
    let same = 0;
    let own = 0;
    for (let k = 0; k < AREA; k++) {
      const value = buffer[k] - mean;
      same += values[base + k] * value;
      own += value * value;
    }
    const gain = own > 0 ? same / own : 1;
    for (let k = 0; k < AREA; k++) {
      const difference = values[base + k] - gain * (buffer[k] - mean);
      bx += difference * slopesX[base + k];
      by += difference * slopesY[base + k];
    }
    const dx = ixx * bx + ixy * by;
    const dy = ixy * bx + iyy * by;
    left += dx;
    top += dy;
    if (dx * dx + dy * dy < PRECISION * PRECISION) {
      const found = { x: left + 0.5 + RADIUS, y: top + 0.5 + RADIUS };
      if (!warp) {
        return found;
      }
      const [xx, xy, yx, yy] = warp;
      const [mx, my] = [found.x - start.x, found.y - start.y];
      return {
        x: start.x + xx * mx + xy * my,
        y: start.y + yx * mx + yy * my,
      };
    }
  }
  return undefined;
};

/** Below this change of shape, a square is taken out as it is: at its edge that is off by a seventh of a pixel. */
const MIN_WARP = 0.02;

/** The change of shape around a point, or nothing when it hardly changes. */
const warpAt = (mapping: Homography, point: Point): Warp | undefined => {
  const here = applyHomography(mapping, point);
  const right = applyHomography(mapping, { x: point.x + 1, y: point.y });
  const below = applyHomography(mapping, { x: point.x, y: point.y + 1 });
  const warp: Warp = [
    right.x - here.x,
    below.x - here.x,
    right.y - here.y,
    below.y - here.y,
  ];
  const change = Math.max(
    Math.abs(warp[0] - 1),
    Math.abs(warp[1]),
    Math.abs(warp[2]),
    Math.abs(warp[3] - 1),
  );
  return change > MIN_WARP ? warp : undefined;
};

/**
 * Pyramidal Lucas-Kanade: slides the surroundings of each point over the
 * other frame until they fit best, first in small pictures, then in larger
 * ones.
 *
 * @param points - Pixel centres in the reference's level 0.
 */
export const createTracker = (
  reference: Pyramid,
  points: readonly Point[],
): Tracker => {
  const prepared = new Map<number, Templates>();
  const templatesOf = (level: number): Templates => {
    const known = prepared.get(level);
    if (known) {
      return known;
    }
    const templates = prepare(reference[level], points, 2 ** level);
    prepared.set(level, templates);
    return templates;
  };
  const window = new Float32Array(WINDOW * WINDOW);
  const buffer = new Float32Array(AREA);
  return {
    track: (frame, guesses, { from, to }, mapping) => {
      const warps = points.map((point, i) =>
        mapping && guesses[i] ? warpAt(mapping, point) : undefined,
      );
      let places = guesses;
      for (let level = from; level >= to; level--) {
        const scale = 2 ** level;
        const templates = templatesOf(level);
        places = places.map((place, index) => {
          if (!place) {
            return undefined;
          }
          const found = follow(
            frame[level],
            templates,
            index,
            { x: place.x / scale, y: place.y / scale },
            warps[index],
            window,
            buffer,
          );
          if (found) {
            return { x: found.x * scale, y: found.y * scale };
          }
          // Too close to the border of a small picture says nothing about the larger ones.
          return level > to ? place : undefined;
        });
      }
      return places;
    },
  };
};
