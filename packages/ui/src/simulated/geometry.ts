import type { Point, Quad, Size } from '@syncrea/stillscan';

/** A projective map, row by row, with the last entry 1. */
type Projection = readonly number[];

/** Gauss-Jordan elimination with row swaps. */
const solve = (rows: readonly (readonly number[])[]): readonly number[] => {
  const n = rows.length;
  const matrix = rows.map((row) => [...row]);
  for (let i = 0; i < n; i++) {
    const pivot = matrix.reduce(
      (best, row, j) =>
        j >= i && Math.abs(row[i]) > Math.abs(matrix[best][i]) ? j : best,
      i,
    );
    [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
    for (let j = 0; j < n; j++) {
      if (j !== i) {
        const factor = matrix[j][i] / matrix[i][i];
        for (let k = i; k <= n; k++) {
          matrix[j][k] -= factor * matrix[i][k];
        }
      }
    }
  }
  return matrix.map((row, i) => row[n] / row[i]);
};

/** Maps a flat sheet of this size onto the corners in a picture. */
export const sheetToPicture = (sheet: Size, quad: Quad): Projection => {
  const { width: w, height: h } = sheet;
  const pairs: readonly (readonly [Point, Point])[] = [
    [{ x: 0, y: 0 }, quad.topLeft],
    [{ x: w, y: 0 }, quad.topRight],
    [{ x: w, y: h }, quad.bottomRight],
    [{ x: 0, y: h }, quad.bottomLeft],
  ];
  return [
    ...solve(
      pairs.flatMap(([{ x, y }, { x: u, y: v }]) => [
        [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
        [0, 0, 0, x, y, 1, -v * x, -v * y, v],
      ]),
    ),
    1,
  ];
};

export const project = (m: Projection, x: number, y: number): Point => {
  const depth = m[6] * x + m[7] * y + m[8];
  return {
    x: (m[0] * x + m[1] * y + m[2]) / depth,
    y: (m[3] * x + m[4] * y + m[5]) / depth,
  };
};
