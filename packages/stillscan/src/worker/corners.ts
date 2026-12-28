import {
  distance,
  isValidQuad,
  quadBounds,
  quadFromPoints,
  quadToPoints,
  type Quad,
  type QuadPoints,
} from '@stillscan/core';

/**
 * How far a corner may be from where it was last seen, as a share of the
 * page's long side. On simulated bursts right corners were up to 4.3 % away,
 * with a very shaky hand and a last look 0.2 s ago. Wrong ones, always a
 * single corner on another line of the page, were 22 % away and more.
 */
const MAX_SHIFT = 0.08;

/**
 * Decides on the corners of a captured picture. The model finds most pages to
 * a few pixels, but now and then it puts one corner somewhere else. That one
 * goes where it was expected, moved like the other three. With more than one
 * out of place the detection is not trusted at all.
 *
 * @param found - What the model says about this picture.
 * @param expected - Where the page was in the live picture, a moment earlier.
 */
export const chooseCorners = (found: Quad, expected: Quad): Quad => {
  const { width, height } = quadBounds(expected);
  const limit = Math.max(width, height) * MAX_SHIFT;
  const before = quadToPoints(expected);
  const after = quadToPoints(found);
  const near = [0, 1, 2, 3].filter(
    (i) => distance(before[i], after[i]) <= limit,
  );
  if (near.length === 4) {
    return found;
  }
  if (near.length < 3) {
    return expected;
  }
  const shift = near.reduce(
    (sum, i) => ({
      x: sum.x + (after[i].x - before[i].x) / 3,
      y: sum.y + (after[i].y - before[i].y) / 3,
    }),
    { x: 0, y: 0 },
  );
  const mended = quadFromPoints(
    after.map((point, i) =>
      near.includes(i)
        ? point
        : { x: before[i].x + shift.x, y: before[i].y + shift.y },
    ) as unknown as QuadPoints,
  );
  return isValidQuad(mended) ? mended : expected;
};
