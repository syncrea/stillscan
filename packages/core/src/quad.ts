import { distance, type Point, type Rect, type Size } from './geometry';
import { fail, succeed, type Result } from './result';

/**
 * The four corners of a page in an image, named by where they are **in the
 * image**, not by how the text on the page runs. Clockwise as seen.
 */
export interface Quad {
  readonly topLeft: Point;
  readonly topRight: Point;
  readonly bottomRight: Point;
  readonly bottomLeft: Point;
}

/** The corners in contract order: top left, top right, bottom right, bottom left. */
export type QuadPoints = readonly [Point, Point, Point, Point];

/** Corner names in contract order. */
export const QUAD_CORNERS = [
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
] as const;

export type QuadCorner = (typeof QUAD_CORNERS)[number];

/** Smallest height of any corner over its diagonal, relative to the longest side. Below it, three corners count as one line. */
const MIN_RELATIVE_BEND = 1e-3;

export const quadToPoints = (quad: Quad): QuadPoints => [
  quad.topLeft,
  quad.topRight,
  quad.bottomRight,
  quad.bottomLeft,
];

export const quadFromPoints = ([
  topLeft,
  topRight,
  bottomRight,
  bottomLeft,
]: QuadPoints): Quad => ({ topLeft, topRight, bottomRight, bottomLeft });

/** The quad that covers a whole image. */
export const quadFromSize = ({ width, height }: Size): Quad => ({
  topLeft: { x: 0, y: 0 },
  topRight: { x: width, y: 0 },
  bottomRight: { x: width, y: height },
  bottomLeft: { x: 0, y: height },
});

/** Applies a function to every corner. */
export const mapQuad = (quad: Quad, map: (point: Point) => Point): Quad => ({
  topLeft: map(quad.topLeft),
  topRight: map(quad.topRight),
  bottomRight: map(quad.bottomRight),
  bottomLeft: map(quad.bottomLeft),
});

/**
 * Names four corners given in any order: clockwise around their centre,
 * starting with the one closest to the top left (smallest x + y).
 */
export const orderCorners = (points: QuadPoints): Quad => {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / 4;
  const cy = points.reduce((sum, p) => sum + p.y, 0) / 4;
  const clockwise = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  const start = clockwise.reduce(
    (best, p, index) =>
      p.x + p.y < clockwise[best].x + clockwise[best].y ? index : best,
    0,
  );
  const at = (offset: number): Point => clockwise[(start + offset) % 4];
  return quadFromPoints([at(0), at(1), at(2), at(3)]);
};

const signedArea = (points: readonly Point[]): number =>
  points.reduce((sum, p, i) => {
    const next = points[(i + 1) % points.length];
    return sum + p.x * next.y - next.x * p.y;
  }, 0) / 2;

/** Area in square pixels. Only meaningful for a valid quad. */
export const quadArea = (quad: Quad): number =>
  Math.abs(signedArea(quadToPoints(quad)));

/** Twice the signed area of a triangle: positive when a, b, c run clockwise in image coordinates. */
const turn = (a: Point, b: Point, c: Point): number =>
  (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);

/**
 * Checks that the corners can belong to a flat page seen by a camera: finite,
 * clockwise, not crossing, no three on one line, no dent.
 */
export const validateQuad = (quad: Quad): Result<Quad, 'invalid-corners'> => {
  const points = quadToPoints(quad);
  if (!points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
    return fail('invalid-corners', 'not finite');
  }
  const longest = Math.max(
    ...points.map((p, i) => distance(p, points[(i + 1) % 4])),
  );
  const bends = points.map((p, i) => {
    const before = points[(i + 3) % 4];
    const after = points[(i + 1) % 4];
    // Height of the corner over the line between its neighbours.
    return turn(before, p, after) / (distance(before, after) || 1);
  });
  const minBend = longest * MIN_RELATIVE_BEND;
  if (longest === 0 || bends.some((bend) => Math.abs(bend) <= minBend)) {
    return fail('invalid-corners', 'three corners on one line');
  }
  const clockwise = bends.filter((bend) => bend > 0).length;
  if (clockwise === 4) {
    return succeed(quad);
  }
  const detail =
    clockwise === 0
      ? 'counter-clockwise'
      : clockwise === 2
        ? 'sides cross'
        : 'dented';
  return fail('invalid-corners', detail);
};

/** Whether `validateQuad` accepts the corners. */
export const isValidQuad = (quad: Quad): boolean => validateQuad(quad).success;

/** Smallest upright rectangle around a quad. */
export const quadBounds = (quad: Quad): Rect => {
  const points = quadToPoints(quad);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};

/** Sutherland-Hodgman: the part of `subject` inside the clockwise convex `clip`. */
const clipPolygon = (
  subject: readonly Point[],
  clip: readonly Point[],
): readonly Point[] =>
  clip.reduce<readonly Point[]>((polygon, a, i) => {
    const b = clip[(i + 1) % clip.length];
    return polygon.flatMap((p, j) => {
      const q = polygon[(j + 1) % polygon.length];
      const sideP = turn(a, b, p);
      const sideQ = turn(a, b, q);
      const kept = sideP >= 0 ? [p] : [];
      if (sideP >= 0 === sideQ >= 0) {
        return kept;
      }
      const t = sideP / (sideP - sideQ);
      return [...kept, { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }];
    });
  }, subject);

/** Intersection over union of two quads, 0 to 1. An invalid quad overlaps nothing. */
export const quadIoU = (a: Quad, b: Quad): number => {
  if (!isValidQuad(a) || !isValidQuad(b)) {
    return 0;
  }
  const overlap = Math.abs(
    signedArea(clipPolygon(quadToPoints(a), quadToPoints(b))),
  );
  return overlap / (quadArea(a) + quadArea(b) - overlap);
};

/**
 * How far the corners moved between two sightings: the largest movement of a
 * corner over the page's size (the square root of its area). Corners change
 * their names when a page turns past 45 degrees, so the best match counts.
 */
export const cornerMovement = (from: Quad, to: Quad): number => {
  const [a, b] = [quadToPoints(from), quadToPoints(to)];
  const largest = [0, 1, 2, 3].map((turn) =>
    Math.max(...a.map((p, i) => distance(p, b[(i + turn) % 4]))),
  );
  return Math.min(...largest) / Math.sqrt(quadArea(to));
};
