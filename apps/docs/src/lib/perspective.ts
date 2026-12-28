/**
 * The perspective maths behind the drawn pages on this site: it lays a flat
 * sheet onto four corners with a CSS `matrix3d`. This is for illustrations
 * only; the scanner has its own implementation in the SDK.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Corners in reading order: top left, top right, bottom right, bottom left. */
export type Quad = readonly [Point, Point, Point, Point];

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A 3 x 3 projective transform, row by row; the last entry is always 1. */
export type Homography = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  1,
];

/** Below this, a pivot means the corners do not span a proper quadrilateral. */
const SINGULAR_PIVOT = 1e-9;

/** Solves a square linear system by Gauss-Jordan elimination with pivoting. */
const solveLinearSystem = (
  coefficients: readonly (readonly number[])[],
  constants: readonly number[],
): readonly number[] => {
  const size = constants.length;
  const rows = coefficients.map((row, index) => [...row, constants[index]]);

  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) {
        pivot = row;
      }
    }
    if (Math.abs(rows[pivot][column]) < SINGULAR_PIVOT) {
      throw new Error('The four corners do not form a quadrilateral.');
    }
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];

    for (let row = 0; row < size; row += 1) {
      if (row === column) {
        continue;
      }
      const factor = rows[row][column] / rows[column][column];
      for (let entry = column; entry <= size; entry += 1) {
        rows[row][entry] -= factor * rows[column][entry];
      }
    }
  }
  return rows.map((row, index) => row[size] / row[index]);
};

/** The transform that takes a flat sheet of the given size onto `quad`. */
export const sheetToQuad = (
  { width, height }: Size,
  quad: Quad,
): Homography => {
  const corners: Quad = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const coefficients = corners.flatMap(({ x, y }, index) => {
    const target = quad[index];
    return [
      [x, y, 1, 0, 0, 0, -target.x * x, -target.x * y],
      [0, 0, 0, x, y, 1, -target.y * x, -target.y * y],
    ];
  });
  const constants = quad.flatMap(({ x, y }) => [x, y]);
  const [a, b, c, d, e, f, g, h] = solveLinearSystem(coefficients, constants);
  return [a, b, c, d, e, f, g, h, 1];
};

/** Where a point of the sheet ends up. */
export const project = (
  [a, b, c, d, e, f, g, h]: Homography,
  { x, y }: Point,
): Point => {
  const depth = g * x + h * y + 1;
  return { x: (a * x + b * y + c) / depth, y: (d * x + e * y + f) / depth };
};

/** The same transform for CSS; it needs `transform-origin: 0 0`. */
export const toMatrix3d = ([a, b, c, d, e, f, g, h]: Homography): string => {
  // CSS lists columns first, and z passes through unchanged.
  const entries = [a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, 1];
  return `matrix3d(${entries.map((entry) => Number(entry.toFixed(8))).join(', ')})`;
};
