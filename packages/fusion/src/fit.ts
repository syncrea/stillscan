import {
  applyHomography,
  composeHomographies,
  homographyFromPairs,
  scaling,
  translation,
  type Homography,
  type Point,
  type PointPair,
} from '@stillscan/core';

/** A small repeatable random source, so the same burst always gives the same result. */
const createPicker = (): ((count: number) => number) => {
  let state = 0x2545f491;
  return (count) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % count;
  };
};

const pickFour = (
  pairs: readonly PointPair[],
  pick: (count: number) => number,
): readonly PointPair[] => {
  const chosen = new Set<PointPair>();
  while (chosen.size < 4) {
    chosen.add(pairs[pick(pairs.length)]);
  }
  return [...chosen];
};

const distancesOf = (
  h: Homography,
  pairs: readonly PointPair[],
): Float64Array =>
  Float64Array.from(pairs, ({ from, to }) => {
    const { x, y } = applyHomography(h, from);
    return Math.hypot(x - to.x, y - to.y);
  });

const MAX_ROUNDS = 300;

/**
 * RANSAC: tries mappings through four random pairs and keeps the one that
 * most pairs agree with. Pairs on a finger, or that slid along a line, do not
 * agree with the page and drop out.
 */
const findConsensus = (
  pairs: readonly PointPair[],
  threshold: number,
): readonly PointPair[] => {
  if (pairs.length < 4) {
    return [];
  }
  const pick = createPicker();
  let best: Homography | undefined;
  let bestCost = Infinity;
  let rounds = MAX_ROUNDS;
  for (let round = 0; round < rounds; round++) {
    const candidate = homographyFromPairs(pickFour(pairs, pick));
    if (!candidate) {
      continue;
    }
    let cost = 0;
    let count = 0;
    for (const d of distancesOf(candidate, pairs)) {
      // Closer is better, not only close enough. NaN counts as far away.
      const isClose = d < threshold;
      cost += isClose ? (d / threshold) ** 2 : 1;
      count += isClose ? 1 : 0;
    }
    if (cost < bestCost && count >= 4) {
      best = candidate;
      bestCost = cost;
      // Enough rounds to have drawn four good pairs with 99.9 % certainty.
      const chance = (count / pairs.length) ** 4;
      rounds = Math.min(
        MAX_ROUNDS,
        chance > 0.999
          ? 8
          : Math.max(8, Math.ceil(Math.log(0.001) / Math.log(1 - chance))),
      );
    }
  }
  if (!best) {
    return [];
  }
  const distances = distancesOf(best, pairs);
  return pairs.filter((_, i) => distances[i] < threshold);
};

/** Inverse of a symmetric positive matrix (n x n, row by row), or nothing when it is singular. */
const invertSymmetric = (
  matrix: Float64Array,
  n: number,
): Float64Array | undefined => {
  const a = Float64Array.from(matrix);
  const inverse = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    inverse[i * n + i] = 1;
  }
  for (let column = 0; column < n; column++) {
    const pivot = a[column * n + column];
    if (!(pivot > 1e-12)) {
      return undefined;
    }
    for (let k = 0; k < n; k++) {
      a[column * n + k] /= pivot;
      inverse[column * n + k] /= pivot;
    }
    for (let row = 0; row < n; row++) {
      const factor = row === column ? 0 : a[row * n + column];
      if (factor !== 0) {
        for (let k = 0; k < n; k++) {
          a[row * n + k] -= factor * a[column * n + k];
          inverse[row * n + k] -= factor * inverse[column * n + k];
        }
      }
    }
  }
  return inverse;
};

interface Fit {
  readonly homography: Homography;
  /** Median distance of the pairs that count, in pixels. */
  readonly residual: number;
  /** How far off the mapping may be at a point, in pixels (standard deviation). */
  readonly uncertaintyAt: (point: Point) => number;
}

/** Tremor hardly stretches the page between two frames. Pixels at the page's edge that would not surprise. */
const EXPECTED_STRETCH = 6;
const EXPECTED_PERSPECTIVE = 4;
/** Moving, turning and coming closer are normal. */
const EXPECTED_MOTION = 400;
/** Tracking is never more exact than this, in pixels. */
const MIN_DEVIATION = 0.04;
const MAX_ITERATIONS = 12;

const medianOf = (values: Float64Array): number => {
  const sorted = Float64Array.from(values).sort();
  return sorted.length === 0 ? 0 : sorted[sorted.length >> 1];
};

/** Slopes of a mapped point with respect to the eight numbers of the mapping, for its x and for its y. */
const slopesAt = (
  p: Float64Array,
  x: number,
  y: number,
  outX: Float64Array,
  outY: Float64Array,
): { readonly u: number; readonly v: number } => {
  const w = 1 / (p[6] * x + p[7] * y + 1);
  const u = ((1 + p[0]) * x + p[1] * y + p[2]) * w;
  const v = (p[3] * x + (1 + p[4]) * y + p[5]) * w;
  outX.set([x * w, y * w, w, 0, 0, 0, -u * x * w, -u * y * w]);
  outY.set([0, 0, 0, x * w, y * w, w, -v * x * w, -v * y * w]);
  return { u, v };
};

/**
 * The most plausible mapping for the given pairs: least squares, with less
 * weight for pairs that are further off.
 *
 * A nearly blank page has only a few points, often in one corner. They would
 * leave the rest of the page to chance, so the fit also knows what a shaking
 * hand can do. With many points this knowledge weighs nothing.
 *
 * @param centre - Middle of the page.
 * @param radius - Half its diagonal.
 */
const fitHomography = (
  pairs: readonly PointPair[],
  centre: Point,
  radius: number,
): Fit | undefined => {
  if (pairs.length < 4) {
    return undefined;
  }
  const from = pairs.map(({ from: p }) => p);
  const xs = Float64Array.from(from, (p) => (p.x - centre.x) / radius);
  const ys = Float64Array.from(from, (p) => (p.y - centre.y) / radius);
  const us = Float64Array.from(pairs, ({ to }) => (to.x - centre.x) / radius);
  const vs = Float64Array.from(pairs, ({ to }) => (to.y - centre.y) / radius);

  // Knowledge about the mapping, as a matrix over its eight numbers.
  const prior = new Float64Array(64);
  const expect = (
    terms: readonly (readonly [index: number, factor: number])[],
    pixels: number,
  ): void => {
    const weight = (radius / pixels) ** 2;
    terms.forEach(([i, a]) =>
      terms.forEach(([j, b]) => {
        prior[i * 8 + j] += a * b * weight;
      }),
    );
  };
  const half = 0.5;
  expect([[2, 1]], EXPECTED_MOTION);
  expect([[5, 1]], EXPECTED_MOTION);
  // Size and turn, then the two ways to stretch.
  expect([[0, half], [4, half]], EXPECTED_MOTION); // prettier-ignore
  expect([[3, half], [1, -half]], EXPECTED_MOTION); // prettier-ignore
  expect([[0, half], [4, -half]], EXPECTED_STRETCH); // prettier-ignore
  expect([[1, half], [3, half]], EXPECTED_STRETCH); // prettier-ignore
  expect([[6, 1]], EXPECTED_PERSPECTIVE);
  expect([[7, 1]], EXPECTED_PERSPECTIVE);

  const p = new Float64Array(8);
  const [jx, jy] = [new Float64Array(8), new Float64Array(8)];
  const distances = new Float64Array(pairs.length);
  const measure = (): void => {
    for (let i = 0; i < pairs.length; i++) {
      const { u, v } = slopesAt(p, xs[i], ys[i], jx, jy);
      distances[i] = Math.hypot(us[i] - u, vs[i] - v) * radius;
    }
  };
  measure();
  // Start from the median shift, so the first weights make sense.
  p[2] = medianOf(us.map((u, i) => u - xs[i]));
  p[5] = medianOf(vs.map((v, i) => v - ys[i]));
  measure();
  let covariance: Float64Array | undefined;
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    // 1.18: from the median distance to the deviation per axis.
    const deviation = Math.max(medianOf(distances) / 1.18, MIN_DEVIATION);
    const matrix = Float64Array.from(prior);
    const side = new Float64Array(8);
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        side[i] -= prior[i * 8 + j] * p[j];
      }
    }
    const unit = (radius / deviation) ** 2;
    for (let k = 0; k < pairs.length; k++) {
      const { u, v } = slopesAt(p, xs[k], ys[k], jx, jy);
      const [ex, ey] = [us[k] - u, vs[k] - v];
      const off = (Math.hypot(ex, ey) * radius) / deviation;
      const weight = unit / (1 + (off / 3) ** 2);
      for (let i = 0; i < 8; i++) {
        side[i] += weight * (jx[i] * ex + jy[i] * ey);
        for (let j = i; j < 8; j++) {
          matrix[i * 8 + j] += weight * (jx[i] * jx[j] + jy[i] * jy[j]);
        }
      }
    }
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < i; j++) {
        matrix[i * 8 + j] = matrix[j * 8 + i];
      }
    }
    covariance = invertSymmetric(matrix, 8);
    if (!covariance) {
      return undefined;
    }
    let change = 0;
    for (let i = 0; i < 8; i++) {
      let step = 0;
      for (let j = 0; j < 8; j++) {
        step += covariance[i * 8 + j] * side[j];
      }
      p[i] += step;
      change = Math.max(change, Math.abs(step) * radius);
    }
    measure();
    if (change < 1e-3) {
      break;
    }
  }
  const known = covariance;
  if (!known || !p.every(Number.isFinite)) {
    return undefined;
  }
  const toUnit = composeHomographies(
    translation(-centre.x, -centre.y),
    scaling(1 / radius),
  );
  const fromUnit = composeHomographies(
    scaling(radius),
    translation(centre.x, centre.y),
  );
  return {
    homography: composeHomographies(
      toUnit,
      [1 + p[0], p[1], p[2], p[3], 1 + p[4], p[5], p[6], p[7], 1],
      fromUnit,
    ),
    residual: medianOf(distances),
    uncertaintyAt: (point) => {
      slopesAt(
        p,
        (point.x - centre.x) / radius,
        (point.y - centre.y) / radius,
        jx,
        jy,
      );
      let variance = 0;
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
          variance += known[i * 8 + j] * (jx[i] * jx[j] + jy[i] * jy[j]);
        }
      }
      return Math.sqrt(variance) * radius;
    },
  };
};

const MAX_REFITS = 3;

/**
 * Finds the mapping most pairs agree with and fits it to all of them.
 *
 * Four random pairs from one line of text say little about the far end of
 * the page, so good pairs there may look wrong at first. After each fit the
 * pairs are judged again, with allowance for how sure the fit is at their
 * place.
 */
export const fitWithOutliers = (
  pairs: readonly PointPair[],
  threshold: number,
  centre: Point,
  radius: number,
): (Fit & { readonly inlierCount: number }) | undefined => {
  let inliers = findConsensus(pairs, threshold);
  let fit = fitHomography(inliers, centre, radius);
  for (let round = 0; fit && round < MAX_REFITS; round++) {
    const { homography, uncertaintyAt } = fit;
    const distances = distancesOf(homography, pairs);
    const agreeing = pairs.filter(
      ({ from }, i) => distances[i] < threshold + 2 * uncertaintyAt(from),
    );
    if (agreeing.length === inliers.length) {
      break;
    }
    inliers = agreeing;
    fit = fitHomography(inliers, centre, radius);
  }
  return fit && { ...fit, inlierCount: inliers.length };
};
