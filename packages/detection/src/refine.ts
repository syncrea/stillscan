import {
  isValidQuad,
  quadFromPoints,
  quadToPoints,
  type PixelImage,
  type Point,
  type Quad,
  type QuadPoints,
} from '@stillscan/core';

type Picture = Extract<PixelImage, { readonly format: 'rgba8' }>;

/** How far from a found side its edge is looked for, as a share of the picture's long side. */
const REACH = 0.012;

/** Places along a side where the edge is looked for. */
const PLACES = 64;

/** The part of a side next to each corner that is left out: a finger, a fold or a round corner. */
const END = 0.06;

/** Distance between two samples across a side, in pixels. */
const STEP = 0.5;

/** Samples on each side of an edge that are compared. */
const WIDTH = 3;

/** Farthest distance of an edge from the line through all of them, in pixels. */
const STRAIGHT = 1;

/** Share of the places that have to agree on the line. Bent paper and hidden sides do not. */
const MIN_AGREEING = 0.6;

/** Least mean step in brightness across the edge, in steps of a byte. */
const MIN_CONTRAST = 6;

/** How much less an edge at the end of the reach counts than one right where the side was found. */
const DISTANCE_COST = 0.4;

type Line = readonly [from: Point, to: Point];

const brightnessAt = (
  { data, width, height }: Picture,
  x: number,
  y: number,
): number => {
  const px = Math.min(Math.max(x - 0.5, 0), width - 1.001);
  const py = Math.min(Math.max(y - 0.5, 0), height - 1.001);
  const [left, top] = [Math.floor(px), Math.floor(py)];
  const [fx, fy] = [px - left, py - top];
  const at = (column: number, row: number): number => {
    const i = (row * width + column) * 4;
    return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  };
  return (
    (at(left, top) * (1 - fx) + at(left + 1, top) * fx) * (1 - fy) +
    (at(left, top + 1) * (1 - fx) + at(left + 1, top + 1) * fx) * fy
  );
};

/** Least squares through the points, as the values at the start and the end of the side. */
const fitLine = (
  points: readonly { readonly along: number; readonly across: number }[],
): readonly [start: number, end: number] => {
  const count = points.length;
  const meanX = points.reduce((sum, { along }) => sum + along, 0) / count;
  const meanY = points.reduce((sum, { across }) => sum + across, 0) / count;
  let [xy, xx] = [0, 0];
  points.forEach(({ along, across }) => {
    xy += (along - meanX) * (across - meanY);
    xx += (along - meanX) ** 2;
  });
  const slope = xx > 0 ? xy / xx : 0;
  return [meanY - slope * meanX, meanY + slope * (1 - meanX)];
};

/** The straight edge next to a side, if there is a clear one. */
const findEdge = (
  picture: Picture,
  [from, to]: Line,
  reach: number,
): Line | undefined => {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy);
  if (length < PLACES / 2) {
    return undefined;
  }
  const normal = { x: -dy / length, y: dx / length };
  const half = Math.ceil(reach / STEP);
  const offsets = 2 * half + 1;
  const alongs = Array.from(
    { length: PLACES },
    (_, i) => END + ((1 - 2 * END) * (i + 0.5)) / PLACES,
  );
  // The step in brightness at each place and each distance from the side.
  const steps = alongs.map((along) => {
    const profile = Array.from({ length: offsets + 2 * WIDTH }, (_, i) => {
      const across = (i - half - WIDTH) * STEP;
      return brightnessAt(
        picture,
        from.x + dx * along + normal.x * across,
        from.y + dy * along + normal.y * across,
      );
    });
    return Float32Array.from({ length: offsets }, (_, i) => {
      let sum = 0;
      for (let k = 1; k <= WIDTH; k++) {
        sum += profile[i + WIDTH + k] - profile[i + WIDTH - k];
      }
      return sum / WIDTH;
    });
  });
  // The line with the strongest step along all of it. Lines of text and noise
  // are strong in places only.
  let best = { score: 0, sum: 0, start: 0, end: 0 };
  for (let start = 0; start < offsets; start++) {
    for (let end = 0; end < offsets; end++) {
      let sum = 0;
      for (let i = 0; i < PLACES; i++) {
        sum += steps[i][Math.round(start + (end - start) * alongs[i])];
      }
      const distance =
        (Math.abs(start - half) + Math.abs(end - half)) / (2 * half);
      const score = Math.abs(sum) * (1 - DISTANCE_COST * distance);
      if (score > best.score) {
        best = { score, sum, start, end };
      }
    }
  }
  if (Math.abs(best.sum) / PLACES < MIN_CONTRAST) {
    return undefined;
  }
  // Finer than a sample: the middle of the step at each place.
  const sign = Math.sign(best.sum);
  const window = Math.ceil(STRAIGHT / STEP) + 1;
  const found = steps.flatMap((values, i) => {
    const middle = Math.round(best.start + (best.end - best.start) * alongs[i]);
    let [weight, moment] = [0, 0];
    for (let k = middle - window; k <= middle + window; k++) {
      const value = Math.max(0, (values[k] ?? 0) * sign);
      weight += value ** 2;
      moment += value ** 2 * k;
    }
    return weight > (MIN_CONTRAST / 2) ** 2
      ? [{ along: alongs[i], across: (moment / weight - half) * STEP }]
      : [];
  });
  if (found.length < PLACES * MIN_AGREEING) {
    return undefined;
  }
  const [start, end] = fitLine(found);
  const agreeing = found.filter(
    ({ along, across }) =>
      Math.abs(start + (end - start) * along - across) <= STRAIGHT,
  );
  if (agreeing.length < PLACES * MIN_AGREEING) {
    return undefined;
  }
  const [a, b] = fitLine(agreeing);
  return [
    { x: from.x + normal.x * a, y: from.y + normal.y * a },
    { x: to.x + normal.x * b, y: to.y + normal.y * b },
  ];
};

const intersect = ([a, b]: Line, [c, d]: Line): Point | undefined => {
  const [abx, aby, cdx, cdy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const cross = abx * cdy - aby * cdx;
  if (Math.abs(cross) < 1e-6) {
    return undefined;
  }
  const t = ((c.x - a.x) * cdy - (c.y - a.y) * cdx) / cross;
  return { x: a.x + abx * t, y: a.y + aby * t };
};

/**
 * Moves found corners onto the page's edges. A model works on a small picture,
 * so its corners are only good to about one of its pixels, and which way they
 * are off changes with every crop. Each side moves to the straight edge right
 * next to it; a side without a clear one stays where it was found.
 *
 * @param quad - In the picture's pixels, like the result.
 */
export const refineQuad = (picture: PixelImage, quad: Quad): Quad => {
  if (picture.format !== 'rgba8') {
    return quad;
  }
  const reach = Math.max(picture.width, picture.height) * REACH;
  const corners = quadToPoints(quad);
  const sides = corners.map((from, i): Line => {
    const side: Line = [from, corners[(i + 1) % 4]];
    return findEdge(picture, side, reach) ?? side;
  });
  const points = corners.map((found, i) => {
    const point = intersect(sides[(i + 3) % 4], sides[i]);
    // Farther than both sides could move together: something is wrong.
    return point &&
      Math.hypot(point.x - found.x, point.y - found.y) <= reach * 2
      ? point
      : found;
  });
  const refined = quadFromPoints(points as unknown as QuadPoints);
  return isValidQuad(refined) ? refined : quad;
};
