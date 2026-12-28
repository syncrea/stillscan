import type { Point } from './geometry';
import { mapQuad, quadToPoints, type Quad } from './quad';

/**
 * A projective mapping between two images, as a row-major 3 x 3 matrix.
 * Names say the direction: `referenceToFrame` takes a point of the reference
 * image and gives the matching point of the frame. For drawing, that is the
 * direction a shader needs: from the output pixel to where to sample.
 */
export type Homography = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

/** Two points that show the same spot. */
export interface PointPair {
  readonly from: Point;
  readonly to: Point;
}

export const IDENTITY_HOMOGRAPHY: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const translation = (x: number, y: number): Homography => [
  1,
  0,
  x,
  0,
  1,
  y,
  0,
  0,
  1,
];

export const scaling = (x: number, y = x): Homography => [
  x,
  0,
  0,
  0,
  y,
  0,
  0,
  0,
  1,
];

/** Maps one point. A point on the horizon gives infinite coordinates. */
export const applyHomography = (h: Homography, { x, y }: Point): Point => {
  const w = h[6] * x + h[7] * y + h[8];
  return {
    x: (h[0] * x + h[1] * y + h[2]) / w,
    y: (h[3] * x + h[4] * y + h[5]) / w,
  };
};

export const applyHomographyToQuad = (h: Homography, quad: Quad): Quad =>
  mapQuad(quad, (point) => applyHomography(h, point));

const multiply = (a: Homography, b: Homography): Homography => {
  const cell = (row: number, column: number): number =>
    a[row * 3] * b[column] +
    a[row * 3 + 1] * b[column + 3] +
    a[row * 3 + 2] * b[column + 6];
  return [
    cell(0, 0),
    cell(0, 1),
    cell(0, 2),
    cell(1, 0),
    cell(1, 1),
    cell(1, 2),
    cell(2, 0),
    cell(2, 1),
    cell(2, 2),
  ];
};

/** Chains mappings in reading order: `composeHomographies(aToB, bToC)` is a to c. */
export const composeHomographies = (
  first: Homography,
  ...rest: readonly Homography[]
): Homography =>
  rest.reduce<Homography>((sofar, next) => multiply(next, sofar), first);

/** The opposite mapping, or `undefined` when the matrix flattens the plane. */
export const invertHomography = (h: Homography): Homography | undefined => {
  const [a, b, c, d, e, f, g, i, j] = h;
  const minorA = e * j - f * i;
  const minorB = f * g - d * j;
  const minorC = d * i - e * g;
  const determinant = a * minorA + b * minorB + c * minorC;
  const size = Math.max(...h.map(Math.abs));
  if (
    !Number.isFinite(determinant) ||
    Math.abs(determinant) <= 1e-14 * size ** 3
  ) {
    return undefined;
  }
  const s = 1 / determinant;
  return [
    minorA * s,
    (c * i - b * j) * s,
    (b * f - c * e) * s,
    minorB * s,
    (a * j - c * g) * s,
    (c * d - a * f) * s,
    minorC * s,
    (b * g - a * i) * s,
    (a * e - b * d) * s,
  ];
};

/** Moves points around the origin at a mean distance of sqrt(2), which keeps the equations well behaved. */
const normalizer = (points: readonly Point[]): Homography | undefined => {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  const spread =
    points.reduce((sum, p) => sum + Math.hypot(p.x - cx, p.y - cy), 0) /
    points.length;
  if (!(spread > 0) || !Number.isFinite(spread)) {
    return undefined;
  }
  return composeHomographies(
    translation(-cx, -cy),
    scaling(Math.SQRT2 / spread),
  );
};

/** Gaussian elimination with partial pivoting on an n x (n + 1) matrix, which it overwrites. */
const solve = (rows: number[][]): number[] | undefined => {
  const n = rows.length;
  for (let column = 0; column < n; column++) {
    let pivot = column;
    for (let row = column + 1; row < n; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) {
        pivot = row;
      }
    }
    if (!(Math.abs(rows[pivot][column]) > 1e-10)) {
      return undefined;
    }
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let row = column + 1; row < n; row++) {
      const factor = rows[row][column] / rows[column][column];
      for (let k = column; k <= n; k++) {
        rows[row][k] -= factor * rows[column][k];
      }
    }
  }
  const solution = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let value = rows[row][n];
    for (let k = row + 1; k < n; k++) {
      value -= rows[row][k] * solution[k];
    }
    solution[row] = value / rows[row][row];
  }
  return solution;
};

/**
 * The homography through four pairs, or the least-squares fit through more.
 * It trusts every pair, so outliers have to be removed before (RANSAC).
 *
 * @returns `undefined` for fewer than four pairs or when they do not determine
 *   a mapping, for example because three of four points lie on one line.
 */
export const homographyFromPairs = (
  pairs: readonly PointPair[],
): Homography | undefined => {
  if (pairs.length < 4) {
    return undefined;
  }
  const normalizeFrom = normalizer(pairs.map((pair) => pair.from));
  const normalizeTo = normalizer(pairs.map((pair) => pair.to));
  if (!normalizeFrom || !normalizeTo) {
    return undefined;
  }
  const equations = pairs.flatMap((pair) => {
    const { x, y } = applyHomography(normalizeFrom, pair.from);
    const { x: u, y: v } = applyHomography(normalizeTo, pair.to);
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    ];
  });
  // Four pairs give a square system. More are solved through the normal
  // equations, which is accurate enough after normalizing.
  const system =
    pairs.length === 4
      ? equations
      : Array.from({ length: 8 }, (_, i) =>
          Array.from({ length: 9 }, (_, j) =>
            equations.reduce((sum, row) => sum + row[i] * row[j], 0),
          ),
        );
  const h = solve(system);
  const denormalizeTo = invertHomography(normalizeTo);
  if (!h || !denormalizeTo) {
    return undefined;
  }
  const mapping = composeHomographies(
    normalizeFrom,
    [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1],
    denormalizeTo,
  );
  return invertHomography(mapping) ? mapping : undefined;
};

/** The homography that takes each corner of one quad to the same corner of another. */
export const homographyBetweenQuads = (
  from: Quad,
  to: Quad,
): Homography | undefined => {
  const targets = quadToPoints(to);
  return homographyFromPairs(
    quadToPoints(from).map((point, i) => ({ from: point, to: targets[i] })),
  );
};
