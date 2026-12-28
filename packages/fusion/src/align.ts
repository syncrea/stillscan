import {
  applyHomography,
  applyHomographyToQuad,
  composeHomographies,
  fail,
  isValidQuad,
  quadArea,
  quadBounds,
  quadFromSize,
  quadToPoints,
  scaling,
  succeed,
  type Alignment,
  type AlignStage,
  type Frame,
  type Homography,
  type Point,
  type PointPair,
  type Quad,
} from '@stillscan/core';
import { breathe } from './breathe';
import { findCorners } from './corners';
import { readFailure } from './failure';
import { fitWithOutliers } from './fit';
import { createLumaReader, type LumaReader } from './luma';
import { buildPyramid, type Pyramid } from './pyramid';
import { estimateShift } from './shift';
import { createTracker, TRACK_BORDER, type Tracker } from './track';

/** Everything happens at half the size: a quarter of the memory, and tracking stays exact enough. */
const SCALE = 2;

const MAX_POINTS = 400;
/** Points that give the first rough mapping. */
const ROUGH_POINTS = 100;

/** How far a pair may be off to agree with a mapping, in pixels of the half-size picture. */
const ROUGH_THRESHOLD = 3;
const FINE_THRESHOLD = 0.75;

const MIN_POINTS = 6;
/** Share of the tracked points that have to agree. */
const MIN_AGREEMENT = 0.4;
/** Limits in pixels of the frame. */
const MAX_RESIDUAL = 0.8;
const MAX_UNCERTAINTY = 1.5;

/** How far around the page points may lie, so its corners on the desk are used too. */
const PAGE_MARGIN = 0.02;

interface Reference {
  readonly pyramid: Pyramid;
  readonly points: readonly Point[];
  readonly tracker: Tracker;
  readonly quad: Quad;
  readonly centre: Point;
  readonly radius: number;
}

const readPyramid = (read: LumaReader, frame: Frame): Pyramid => {
  const width = Math.floor(frame.width / SCALE);
  const height = Math.floor(frame.height / SCALE);
  return buildPyramid(
    read(frame, {
      area: { x: 0, y: 0, width: width * SCALE, height: height * SCALE },
      width,
      height,
      sampling: 'average',
    }),
  );
};

const isInsideQuad = (quad: Quad, { x, y }: Point): boolean => {
  const points = quadToPoints(quad);
  return points.every((a, i) => {
    const b = points[(i + 1) % 4];
    return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0;
  });
};

/** A quad grown around its centre. */
const growQuad = (quad: Quad, centre: Point, factor: number): Quad =>
  applyHomographyToQuad(
    composeHomographies(
      [1, 0, -centre.x, 0, 1, -centre.y, 0, 0, 1],
      scaling(factor),
      [1, 0, centre.x, 0, 1, centre.y, 0, 0, 1],
    ),
    quad,
  );

/** Prepares what all frames are compared with. `quad` is in half-size pixels from here on. */
const prepareReference = (
  read: LumaReader,
  frame: Frame,
  pageQuad: Quad | undefined,
): Reference => {
  const pyramid = readPyramid(read, frame);
  const quad = applyHomographyToQuad(
    scaling(1 / SCALE),
    pageQuad ?? quadFromSize(frame),
  );
  const corners = quadToPoints(quad);
  const centre = {
    x: corners.reduce((sum, { x }) => sum + x, 0) / 4,
    y: corners.reduce((sum, { y }) => sum + y, 0) / 4,
  };
  const allowed = growQuad(quad, centre, 1 + 2 * PAGE_MARGIN);
  // Corners are looked for in a smaller picture, which is faster and prefers
  // shapes that survive a little blur.
  const level = Math.min(1, pyramid.length - 1);
  const factor = 2 ** level;
  const points = findCorners(pyramid[level], {
    maxCorners: MAX_POINTS,
    border: TRACK_BORDER,
    isAllowed: (x, y) =>
      isInsideQuad(allowed, { x: x * factor, y: y * factor }),
  }).map(({ x, y }) => ({
    x: Math.floor(x * factor) + 0.5,
    y: Math.floor(y * factor) + 0.5,
  }));
  return {
    pyramid,
    points,
    tracker: createTracker(pyramid, points),
    quad,
    centre,
    radius: Math.max(
      ...corners.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y)),
    ),
  };
};

const toPairs = (
  points: readonly Point[],
  places: readonly (Point | undefined)[],
): readonly PointPair[] =>
  points.flatMap((from, i) => {
    const to = places[i];
    return to ? [{ from, to }] : [];
  });

/** The rough mapping: a shift, improved by the strongest points in the small pictures. */
const roughMapping = (
  { pyramid, points, tracker, quad, centre, radius }: Reference,
  frame: Pyramid,
): Homography => {
  const shift = estimateShift(pyramid, frame, quadBounds(quad));
  const shifted: Homography = [1, 0, shift.x, 0, 1, shift.y, 0, 0, 1];
  const places = tracker.track(
    frame,
    points.map((point, i) =>
      i < ROUGH_POINTS ? applyHomography(shifted, point) : undefined,
    ),
    { from: Math.min(3, frame.length - 1), to: Math.min(1, frame.length - 1) },
  );
  return (
    fitWithOutliers(toPairs(points, places), ROUGH_THRESHOLD, centre, radius)
      ?.homography ?? shifted
  );
};

const alignFrame = (reference: Reference, frame: Pyramid): Alignment => {
  const { points, tracker, centre, radius, quad } = reference;
  if (points.length < MIN_POINTS) {
    return { aligned: false };
  }
  const rough = roughMapping(reference, frame);
  const pairs = toPairs(
    points,
    tracker.track(
      frame,
      points.map((point) => applyHomography(rough, point)),
      { from: Math.min(1, frame.length - 1), to: 0 },
    ),
  );
  const fit = fitWithOutliers(pairs, FINE_THRESHOLD, centre, radius);
  if (
    !fit ||
    fit.inlierCount < MIN_POINTS ||
    fit.inlierCount < MIN_AGREEMENT * pairs.length
  ) {
    return { aligned: false };
  }
  const residual = fit.residual * SCALE;
  const uncertainty =
    Math.max(...quadToPoints(quad).map(fit.uncertaintyAt)) * SCALE;
  const moved = applyHomographyToQuad(fit.homography, quad);
  const growth = quadArea(moved) / quadArea(quad);
  if (
    residual > MAX_RESIDUAL ||
    uncertainty > MAX_UNCERTAINTY ||
    !isValidQuad(moved) ||
    growth < 0.5 ||
    growth > 2
  ) {
    return { aligned: false };
  }
  return {
    aligned: true,
    residual,
    referenceToFrame: composeHomographies(
      scaling(1 / SCALE),
      fit.homography,
      scaling(SCALE),
    ),
  };
};

/**
 * The built-in align stage, in plain TypeScript: finds corners on the
 * reference, follows them into each frame (Lucas-Kanade), and fits a
 * homography to the pairs that agree (RANSAC, then least squares).
 *
 * A frame counts as not aligned when too few points agree or when they would
 * leave parts of the page to chance.
 */
export const createAlignStage = (): AlignStage => {
  const read = createLumaReader();
  // A running stack asks again and again with the same reference. This keeps
  // what was worked out about it, as long as the frame itself lives.
  const known = new WeakMap<
    Frame,
    { readonly quad?: Quad; readonly prepared: Reference }
  >();
  const prepare = (frame: Frame, quad: Quad | undefined): Reference => {
    const earlier = known.get(frame);
    if (earlier && earlier.quad === quad) {
      return earlier.prepared;
    }
    const prepared = prepareReference(read, frame, quad);
    known.set(frame, { prepared, ...(quad && { quad }) });
    return prepared;
  };
  return async ({ reference, frames, quad }, { signal }) => {
    if (signal.aborted) {
      return fail('aborted');
    }
    try {
      const prepared = prepare(reference, quad);
      const alignments: Alignment[] = [];
      for (const frame of frames) {
        await breathe();
        if (signal.aborted) {
          return fail('aborted');
        }
        alignments.push(alignFrame(prepared, readPyramid(read, frame)));
      }
      return succeed(alignments);
    } catch (error) {
      return readFailure(error);
    }
  };
};
