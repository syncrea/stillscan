import {
  distance,
  homographyBetweenQuads,
  quadArea,
  quadFromSize,
  quadToPoints,
  type Quad,
  type Size,
} from '@stillscan/core';

/**
 * Focal length over long side of a phone's main camera. An assumption: a lens
 * 16 % off changes a tilt of 30 degrees by about 4 degrees.
 */
const ASSUMED_FOCAL_LENGTH = 0.8;

/** The page's share of the picture's area. */
export const pageAreaShare = (quad: Quad, { width, height }: Size): number =>
  quadArea(quad) / (width * height);

/** Distance of the closest corner to the picture's edge, as a share of the short side. Negative when a corner lies outside. */
export const pageEdgeDistance = (quad: Quad, { width, height }: Size): number =>
  Math.min(
    ...quadToPoints(quad).flatMap(({ x, y }) => [x, y, width - x, height - y]),
  ) / Math.min(width, height);

/**
 * Angle in degrees between the camera's axis and the page's perpendicular: 0
 * when the phone is held parallel to the page. Turning the page on the table
 * or moving it aside does not count as tilt.
 */
export const pageTilt = (quad: Quad, { width, height }: Size): number => {
  const h = homographyBetweenQuads(quadFromSize({ width: 1, height: 1 }), quad);
  if (!h) {
    return 0;
  }
  const focal = ASSUMED_FOCAL_LENGTH * Math.max(width, height);
  // The page's two directions in space, up to a common factor.
  const direction = (column: 0 | 1): readonly [number, number, number] => {
    const depth = h[6 + column];
    return [
      (h[column] - (width / 2) * depth) / focal,
      (h[3 + column] - (height / 2) * depth) / focal,
      depth,
    ];
  };
  const [ax, ay, az] = direction(0);
  const [bx, by, bz] = direction(1);
  const normal = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
  const cosine = Math.abs(normal[2]) / Math.hypot(...normal);
  return (Math.acos(Math.min(cosine, 1)) * 180) / Math.PI;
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
