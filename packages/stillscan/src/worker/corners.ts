import {
  distance,
  isValidQuad,
  quadBounds,
  quadFromPoints,
  quadToPoints,
  type Point,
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

const meanOf = (points: readonly Point[]): Point => ({
  x: points.reduce((sum, { x }) => sum + x, 0) / points.length,
  y: points.reduce((sum, { y }) => sum + y, 0) / points.length,
});

/**
 * How far a single corner may move away from the other three, as a share of
 * the long side. A hand at rest does up to 2.3 % in 0.2 s, simulated. The
 * model's smaller mistakes begin at 3 %.
 */
const MAX_ODD = 0.025;

/** How closely the other three have to agree for that. They do not while the phone is turned. */
const MAX_SPREAD = 0.01;

/**
 * Decides on the corners of a captured picture. The model finds most pages to
 * a few pixels, but now and then it puts one corner somewhere else. That one
 * goes where it was expected, moved like the other three. With more than one
 * far out of place the detection is not trusted at all.
 *
 * @param found - What the model says about this picture.
 * @param expected - Where the page was in the live picture, a moment earlier.
 */
export const chooseCorners = (found: Quad, expected: Quad): Quad => {
  const { width, height } = quadBounds(expected);
  const long = Math.max(width, height);
  const before = quadToPoints(expected);
  const after = quadToPoints(found);
  const shifts = after.map(({ x, y }, i) => ({
    x: x - before[i].x,
    y: y - before[i].y,
  }));
  const far = shifts.filter(({ x, y }) => Math.hypot(x, y) > long * MAX_SHIFT);
  if (far.length > 1) {
    return expected;
  }
  const wrong = shifts.findIndex((shift) => {
    const others = shifts.filter((other) => other !== shift);
    const middle = meanOf(others);
    return far.length === 1
      ? shift === far[0]
      : distance(shift, middle) > long * MAX_ODD &&
          others.every((other) => distance(other, middle) < long * MAX_SPREAD);
  });
  if (wrong < 0) {
    return found;
  }
  const shift = meanOf(shifts.filter((_, i) => i !== wrong));
  const mended = quadFromPoints(
    after.map((point, i) =>
      i === wrong
        ? { x: before[i].x + shift.x, y: before[i].y + shift.y }
        : point,
    ) as unknown as QuadPoints,
  );
  return isValidQuad(mended) ? mended : expected;
};
