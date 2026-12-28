import {
  applyHomographyToQuad,
  composeHomographies,
  homographyBetweenQuads,
  isValidQuad,
  mapQuad,
  quadFromSize,
  quadToPoints,
  scaling,
  translation,
  type Point,
  type Quad,
  type Size,
} from '@stillscan/core';

/** A page as one frame of a camera saw it. Different pages are fine, different cameras or zooms are not. */
export interface PageView {
  /** Corners in the coordinates of the full, uncropped picture. */
  readonly quad: Quad;
  /** Size of the full, uncropped picture. It may differ between views, for example in a smaller preview. */
  readonly imageSize: Size;
}

export interface FocalLengthInput {
  readonly views: readonly PageView[];
  /** The picture the result is meant for. It has to show the same field of view as the views. */
  readonly imageSize: Size;
  /** Typical error of a corner as a share of the long side. */
  readonly cornerNoise?: number;
}

export interface FocalLengthEstimate {
  /** In pixels of the picture asked for, ready for `RectifyInput.focalLength`. */
  readonly focalLength: number;
  /** Expected error as a share of the focal length (one standard deviation). */
  readonly relativeError: number;
  /**
   * Probability, 0 to 1, that the focal length is within 5 % of the truth, if
   * the corners are as good as `cornerNoise` says. Above
   * `MIN_FOCAL_LENGTH_CONFIDENCE` it is better than the usual assumption.
   */
  readonly confidence: number;
}

/** From here on, an estimate is worth passing to the straightening. */
export const MIN_FOCAL_LENGTH_CONFIDENCE = 0.6;

/** About 4 pixels in a 4K picture. */
const DEFAULT_CORNER_NOISE = 0.001;

/** The lenses to look for, as focal length over long side. The same range as in core. */
const RANGE = { min: 0.45, max: 2.5 };
const GRID_STEPS = 120;

/** Views whose corners differ less than this (over the long side) repeat each other's errors. */
const SAME_VIEW_DISTANCE = 0.02;

/** From here on, a residual counts linearly instead of squared, so one wrong detection cannot win. */
const OUTLIER = 2.5;

type Vector = readonly [number, number, number];

/** Directions of the page's sides in the picture, for a picture of long side 1. */
interface Sides {
  readonly across: Vector;
  readonly down: Vector;
}

const readSides = (quad: Quad): Sides | undefined => {
  const h = homographyBetweenQuads(quadFromSize({ width: 1, height: 1 }), quad);
  return h && { across: [h[0], h[3], h[6]], down: [h[1], h[4], h[7]] };
};

/** Cosine of the angle between the page's sides if the lens had this focal length. 0 for the true one. */
const skew = ({ across: a, down: b }: Sides, focal: number): number => {
  const dot = (p: Vector, q: Vector): number =>
    (p[0] * q[0] + p[1] * q[1]) / focal ** 2 + p[2] * q[2];
  return dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b));
};

/** How far wrong corners throw the skew off (one standard deviation). */
const skewNoise = (quad: Quad, focal: number, cornerNoise: number): number => {
  const step = 1e-4;
  const at = (moved: Quad): number => {
    const sides = readSides(moved);
    return sides ? skew(sides, focal) : NaN;
  };
  const before = at(quad);
  const nudges: readonly Point[] = [
    { x: step, y: 0 },
    { x: 0, y: step },
  ];
  const variance = quadToPoints(quad)
    .flatMap((corner) =>
      nudges.map((nudge) =>
        at(
          mapQuad(quad, (point) =>
            point === corner
              ? { x: point.x + nudge.x, y: point.y + nudge.y }
              : point,
          ),
        ),
      ),
    )
    .reduce((sum, after) => sum + ((after - before) / step) ** 2, 0);
  return Math.sqrt(variance) * cornerNoise;
};

/** Mean distance of matching corners. */
const quadDistance = (a: Quad, b: Quad): number => {
  const others = quadToPoints(b);
  return (
    quadToPoints(a).reduce(
      (sum, p, i) => sum + Math.hypot(p.x - others[i].x, p.y - others[i].y),
      0,
    ) / 4
  );
};

const robust = (residual: number): number => {
  const size = Math.abs(residual);
  return size <= OUTLIER ? size ** 2 : OUTLIER * (2 * size - OUTLIER);
};

/** Probability that a normal value lies within +-z standard deviations. */
const withinDeviations = (z: number): number => {
  // Abramowitz and Stegun 7.1.27 for the error function.
  const x = z / Math.SQRT2;
  const p =
    1 +
    0.278393 * x +
    0.230389 * x ** 2 +
    0.000972 * x ** 3 +
    0.078108 * x ** 4;
  return 1 - 1 / p ** 4;
};

/**
 * The camera's focal length from several earlier views of pages.
 *
 * The sides of a page are perpendicular, and only the true focal length makes
 * them so in every view. A view helps when the page is tilted over both of its
 * axes; views from straight above or tilted over one axis say nothing and
 * count for nothing. Views that repeat each other are counted as one, because
 * a detector makes the same mistake in the same picture.
 *
 * @returns `undefined` when no view says anything about the lens.
 */
export const estimateFocalLength = ({
  views,
  imageSize,
  cornerNoise = DEFAULT_CORNER_NOISE,
}: FocalLengthInput): FocalLengthEstimate | undefined => {
  const quads = views
    .filter(({ quad }) => isValidQuad(quad))
    .map(({ quad, imageSize: { width, height } }) =>
      applyHomographyToQuad(
        composeHomographies(
          translation(-width / 2, -height / 2),
          scaling(1 / Math.max(width, height)),
        ),
        quad,
      ),
    );
  const constraints = quads.flatMap((quad) => {
    const sides = readSides(quad);
    const noise = skewNoise(quad, 0.8, cornerNoise);
    const repeats = quads.filter(
      (other) => quadDistance(quad, other) < SAME_VIEW_DISTANCE,
    ).length;
    return sides && Number.isFinite(noise)
      ? [{ sides, noise, weight: 1 / repeats }]
      : [];
  });
  const cost = (logFocal: number): number =>
    constraints.reduce(
      (sum, { sides, noise, weight }) =>
        sum + weight * robust(skew(sides, Math.exp(logFocal)) / noise),
      0,
    );
  const [low, high] = [Math.log(RANGE.min), Math.log(RANGE.max)];
  const step = (high - low) / GRID_STEPS;
  let best = low;
  for (let i = 1; i <= GRID_STEPS; i++) {
    if (cost(low + i * step) < cost(best)) {
      best = low + i * step;
    }
  }
  // Close in on the minimum between the neighbouring steps.
  for (let width = step / 2; width > 1e-5; width /= 2) {
    best = [best, best - width, best + width].reduce((a, b) =>
      cost(b) < cost(a) ? b : a,
    );
  }
  if (best - low < step || high - best < step) {
    return undefined;
  }
  const information = constraints.reduce((sum, { sides, noise, weight }) => {
    const slope =
      (skew(sides, Math.exp(best + 0.01)) -
        skew(sides, Math.exp(best - 0.01))) /
      0.02;
    return sum + weight * (slope / noise) ** 2;
  }, 0);
  // Views that contradict each other more than the noise explains make the result less certain.
  const independent = constraints.reduce((sum, { weight }) => sum + weight, 0);
  const contradiction = Math.max(1, cost(best) / Math.max(1, independent - 1));
  const relativeError = Math.sqrt(contradiction / information);
  return Number.isFinite(relativeError)
    ? {
        focalLength:
          Math.exp(best) * Math.max(imageSize.width, imageSize.height),
        relativeError,
        confidence: withinDeviations(0.05 / relativeError),
      }
    : undefined;
};
